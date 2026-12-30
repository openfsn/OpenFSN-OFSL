// OFSL deferred 异步操作完成状态存储：维护代际与因果 token 防止迟到回调污染。

export const DeferredStatus = Object.freeze({
  OK: 0,
  INVALID_ARG: -2,
  NOT_INITIALIZED: -4,
  BUSY: -7,
} as const);

export const DeferredOperationState = Object.freeze({
  PENDING: 'pending',
  READY: 'ready',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  CONSUMED: 'consumed',
} as const);

export type DeferredOperationStateValue = (typeof DeferredOperationState)[keyof typeof DeferredOperationState];

export interface DeferredRequestToken {
  readonly ownerToken: string | number;
  readonly generation: number;
  readonly requestToken: number;
}

export interface DeferredWaiterToken extends DeferredRequestToken {
  readonly waiterToken: number;
}

export interface DeferredCallbackScope extends DeferredRequestToken {
  readonly causalToken: number;
}

export interface DeferredCompletionStoreOptions {
  ownerToken?: string | number;
  generation?: number;
  onRelease?: ((request: DeferredRequestToken) => void) | null;
}

export interface DeferredBeginResult {
  readonly status: number;
  readonly request: DeferredRequestToken | null;
  readonly waiter: DeferredWaiterToken | null;
}

export interface DeferredRequestTakeResult {
  readonly status: number;
  readonly scope: DeferredCallbackScope | null;
  readonly key: string | null;
  readonly requestBytes: Uint8Array | null;
}

export interface DeferredPollResult {
  readonly status: number;
  readonly state: DeferredOperationStateValue | null;
}

export interface DeferredTakeResult<T = unknown> {
  readonly status: number;
  readonly state: DeferredOperationStateValue | null;
  readonly value?: T;
}

interface DeferredOperationEntry<T> {
  ownerToken: string | number;
  generation: number;
  requestToken: number;
  key: string;
  requestBytes: Uint8Array;
  state: DeferredOperationStateValue;
  completionStatus: number;
  value: T | undefined;
  scopeLive: boolean;
  requestTaken: boolean;
  causalToken: number | null;
  released: boolean;
  waiters: Map<number, boolean>;
}

const nextTokenState = { value: 1 };

function nextToken(): number {
  const token = nextTokenState.value;
  if (!Number.isSafeInteger(token) || token <= 0) throw new Error('deferred token exhausted');
  nextTokenState.value += 1;
  return token;
}

function isToken(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isGeneration(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function copyRequestBytes(value: unknown, fallback: string): Uint8Array {
  if (value === null || value === undefined) return new TextEncoder().encode(fallback);
  if (value instanceof Uint8Array) return new Uint8Array(value);
  throw new TypeError('requestBytes must be Uint8Array');
}

function frozenRequest<T>(operation: DeferredOperationEntry<T>): DeferredRequestToken {
  return Object.freeze({
    ownerToken: operation.ownerToken,
    generation: operation.generation,
    requestToken: operation.requestToken,
  });
}

function frozenWaiter<T>(operation: DeferredOperationEntry<T>, waiterToken: number): DeferredWaiterToken {
  return Object.freeze({
    ...frozenRequest(operation),
    waiterToken,
  });
}

export class DeferredCompletionStore<T = unknown> {
  readonly ownerToken: string | number;
  generation: number;
  private readonly onRelease: ((request: DeferredRequestToken) => void) | null;
  private readonly operations = new Map<number, DeferredOperationEntry<T>>();
  private disposed = false;

  // WHY：JS 与 Native 必须共用代际、因果 token 规则，避免迟到回调污染新请求。
  constructor({ ownerToken = `owner-${nextToken()}`, generation = 1, onRelease = null }: DeferredCompletionStoreOptions = {}) {
    if (ownerToken === null || ownerToken === undefined) throw new TypeError('ownerToken is required');
    if (!isGeneration(generation)) throw new TypeError('generation must be a positive safe integer');
    if (onRelease !== null && typeof onRelease !== 'function') throw new TypeError('onRelease must be a function');
    this.ownerToken = ownerToken;
    this.generation = generation;
    this.onRelease = onRelease;
  }

  setGeneration(generation: number): number {
    if (!isGeneration(generation) || this.disposed) return DeferredStatus.INVALID_ARG;
    if (generation === this.generation) return DeferredStatus.INVALID_ARG;
    this.generation = generation;
    return DeferredStatus.OK;
  }

  begin(key: string, scope: DeferredCallbackScope | null = null, requestBytes: Uint8Array | null = null): DeferredBeginResult {
    if (this.disposed) return { status: DeferredStatus.NOT_INITIALIZED, request: null, waiter: null };
    if (typeof key !== 'string' || key.length === 0) {
      return { status: DeferredStatus.INVALID_ARG, request: null, waiter: null };
    }
    if (scope !== null) {
      const operation = this.#findByScope(scope);
      if (!operation) return { status: DeferredStatus.INVALID_ARG, request: null, waiter: null };
      if (operation.state === DeferredOperationState.PENDING && operation.scopeLive === true) {
        return { status: DeferredStatus.BUSY, request: null, waiter: null };
      }
      return { status: DeferredStatus.INVALID_ARG, request: null, waiter: null };
    }

    const operation = [...this.operations.values()].find((candidate) => (
      candidate.key === key
      && candidate.generation === this.generation
      && candidate.state === DeferredOperationState.PENDING
    ));
    if (operation) {
      const waiterToken = nextToken();
      operation.waiters.set(waiterToken, true);
      return {
        status: DeferredStatus.OK,
        request: frozenRequest(operation),
        waiter: frozenWaiter(operation, waiterToken),
      };
    }

    const created: DeferredOperationEntry<T> = {
      ownerToken: this.ownerToken,
      generation: this.generation,
      requestToken: nextToken(),
      key,
      requestBytes: copyRequestBytes(requestBytes, key),
      state: DeferredOperationState.PENDING,
      completionStatus: DeferredStatus.OK,
      value: undefined,
      scopeLive: false,
      requestTaken: false,
      causalToken: null,
      released: false,
      waiters: new Map(),
    };
    created.waiters.set(nextToken(), true);
    this.operations.set(created.requestToken, created);
    const waiterToken = [...created.waiters.keys()][0];
    return {
      status: DeferredStatus.OK,
      request: frozenRequest(created),
      waiter: frozenWaiter(created, waiterToken),
    };
  }

  requestTake(request: DeferredRequestToken): DeferredRequestTakeResult {
    const operation = this.#findByRequest(request);
    if (!operation || operation.state !== DeferredOperationState.PENDING) {
      return { status: DeferredStatus.INVALID_ARG, scope: null, key: null, requestBytes: null };
    }
    if (operation.requestTaken && operation.causalToken !== null) {
      return {
        status: DeferredStatus.OK,
        scope: Object.freeze({
          ownerToken: operation.ownerToken,
          generation: operation.generation,
          requestToken: operation.requestToken,
          causalToken: operation.causalToken,
        }),
        key: operation.key,
        requestBytes: new Uint8Array(operation.requestBytes),
      };
    }
    operation.requestTaken = true;
    operation.scopeLive = true;
    operation.causalToken = nextToken();
    const scope = Object.freeze({
      ownerToken: operation.ownerToken,
      generation: operation.generation,
      requestToken: operation.requestToken,
      causalToken: operation.causalToken,
    });
    return {
      status: DeferredStatus.OK,
      scope,
      key: operation.key,
      requestBytes: new Uint8Array(operation.requestBytes),
    };
  }

  complete(scope: DeferredCallbackScope, value: T, completionStatus: number = DeferredStatus.OK): number {
    const operation = this.#findByScope(scope);
    if (!operation || operation.state !== DeferredOperationState.PENDING || operation.scopeLive !== true) {
      return DeferredStatus.INVALID_ARG;
    }
    if (!Number.isSafeInteger(completionStatus)) return DeferredStatus.INVALID_ARG;
    operation.value = value;
    operation.completionStatus = completionStatus;
    operation.state = completionStatus === DeferredStatus.OK
      ? DeferredOperationState.READY
      : DeferredOperationState.FAILED;
    operation.scopeLive = false;
    this.#release(operation);
    return DeferredStatus.OK;
  }

  poll(handle: DeferredRequestToken | DeferredWaiterToken): DeferredPollResult {
    const operation = this.#findByHandle(handle);
    if (!operation) return { status: DeferredStatus.NOT_INITIALIZED, state: null };
    return { status: DeferredStatus.OK, state: operation.state };
  }

  take(waiter: DeferredWaiterToken): DeferredTakeResult<T> {
    const operation = this.#findByWaiter(waiter);
    if (!operation) return { status: DeferredStatus.NOT_INITIALIZED, state: null, value: undefined };
    if (operation.state !== DeferredOperationState.READY && operation.state !== DeferredOperationState.FAILED) {
      return { status: DeferredStatus.BUSY, state: operation.state, value: undefined };
    }
    operation.waiters.set(waiter.waiterToken, false);
    const hasActiveWaiters = [...operation.waiters.values()].some((active) => active);
    const resultState = hasActiveWaiters ? operation.state : DeferredOperationState.CONSUMED;
    const result: DeferredTakeResult<T> = {
      status: operation.completionStatus,
      state: resultState,
      value: operation.value,
    };
    if (!hasActiveWaiters) {
      operation.state = DeferredOperationState.CONSUMED;
      this.operations.delete(operation.requestToken);
    }
    return result;
  }

  cancel(waiter: DeferredWaiterToken): number {
    const operation = this.#findByWaiter(waiter);
    if (!operation) return DeferredStatus.NOT_INITIALIZED;
    operation.waiters.set(waiter.waiterToken, false);
    if (![...operation.waiters.values()].some((active) => active)) {
      if (operation.state === DeferredOperationState.PENDING) operation.state = DeferredOperationState.CANCELLED;
      operation.scopeLive = false;
      this.#release(operation);
      this.operations.delete(operation.requestToken);
    }
    return DeferredStatus.OK;
  }

  destroy(request: DeferredRequestToken | DeferredWaiterToken): number {
    if (request && Object.hasOwn(request, 'waiterToken')) return this.#destroyWaiter(request as DeferredWaiterToken);
    const operation = this.#findByRequest(request);
    if (!operation) return DeferredStatus.NOT_INITIALIZED;
    operation.scopeLive = false;
    this.#release(operation);
    this.operations.delete(operation.requestToken);
    return DeferredStatus.OK;
  }

  #destroyWaiter(waiter: DeferredWaiterToken): number {
    const operation = this.#findByWaiter(waiter);
    if (!operation) return DeferredStatus.NOT_INITIALIZED;
    operation.waiters.set(waiter.waiterToken, false);
    if ([...operation.waiters.values()].some((active) => active)) return DeferredStatus.OK;
    if (operation.state === DeferredOperationState.PENDING) operation.state = DeferredOperationState.CANCELLED;
    operation.scopeLive = false;
    this.#release(operation);
    this.operations.delete(operation.requestToken);
    return DeferredStatus.OK;
  }

  dispose(): number {
    if (this.disposed) return DeferredStatus.OK;
    this.disposed = true;
    for (const operation of this.operations.values()) {
      operation.scopeLive = false;
      this.#release(operation);
    }
    this.operations.clear();
    return DeferredStatus.OK;
  }

  #findByRequest(request: DeferredRequestToken | null | undefined): DeferredOperationEntry<T> | null {
    if (!request || !isToken(request.requestToken) || request.ownerToken !== this.ownerToken) return null;
    const operation = this.operations.get(request.requestToken);
    return operation && request.generation === operation.generation ? operation : null;
  }

  #findByScope(scope: DeferredCallbackScope | null | undefined): DeferredOperationEntry<T> | null {
    if (!scope || !isToken(scope.requestToken) || !isToken(scope.causalToken) || scope.ownerToken !== this.ownerToken) return null;
    const operation = this.operations.get(scope.requestToken);
    if (!operation) return null;
    if (scope.generation !== operation.generation || scope.causalToken !== operation.causalToken) return null;
    return operation;
  }

  #findByHandle(handle: DeferredRequestToken | DeferredWaiterToken | null | undefined): DeferredOperationEntry<T> | null {
    if (!handle || !isToken(handle.requestToken) || handle.ownerToken !== this.ownerToken) return null;
    const operation = this.operations.get(handle.requestToken);
    if (!operation || handle.generation !== operation.generation) return null;
    if (Object.hasOwn(handle, 'waiterToken')) {
      const waiterToken = (handle as DeferredWaiterToken).waiterToken;
      if (!isToken(waiterToken) || operation.waiters.get(waiterToken) !== true) return null;
    }
    return operation;
  }

  #findByWaiter(waiter: DeferredWaiterToken | null | undefined): DeferredOperationEntry<T> | null {
    return this.#findByHandle(waiter);
  }

  #release(operation: DeferredOperationEntry<T>): void {
    if (operation.released) return;
    operation.released = true;
    this.onRelease?.({
      ownerToken: operation.ownerToken,
      generation: operation.generation,
      requestToken: operation.requestToken,
    });
  }
}
