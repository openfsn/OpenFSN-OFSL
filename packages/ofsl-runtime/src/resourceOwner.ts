// 同一 WASM 实例的调用准入与终态管理；资源 payload 和配额仍只由 Core 持有。

interface LeaseState {
  live: boolean;
  parent: boolean;
  pending: number;
}

interface ResourceOwnerWasmTarget {
  readonly moduleName: string;
  readonly deferredDispatcher: unknown;
  toError(moduleName: string, status: number): Error;
  [key: string]: unknown;
}

const OPERATION_METHODS = [
  'call', 'createHandle', 'destroyHandle', 'callNoHandle', 'callDeferredRequestTake', 'runDeferred',
  'callBytes', 'callBytesVector', 'callOptionalBytesVector', 'callJson', 'callOptionalJson',
  'callString', 'callOptionalString', 'callBool', 'callOptionalBool', 'callI64', 'callOptionalI64',
  'createContext', 'registerDeferredDispatcher', 'registerCallbackFunction', 'allocateCallbackOutput',
] as const;

export class ResourceOwner {
  readonly wasm: ResourceOwnerWasmTarget;
  readonly cleanup: (() => unknown | Promise<unknown>) | undefined;
  readonly evict: () => void;
  readonly unavailable: () => Error;
  phase: 'active' | 'closing' | 'closed' = 'active';
  pending = 0;
  callbackDepth = 0;
  private callbackLease: LeaseState | null = null;
  private resolveIdle: (() => void) | null = null;
  private closing: Promise<void> | undefined;
  private readonly originals = new Map<string, (...args: unknown[]) => unknown>();

  constructor(
    wasm: ResourceOwnerWasmTarget,
    cleanup: (() => unknown | Promise<unknown>) | undefined,
    evict: () => void,
    unavailable: () => Error,
  ) {
    this.wasm = wasm;
    this.cleanup = cleanup;
    this.evict = evict;
    this.unavailable = unavailable;
    for (const name of OPERATION_METHODS) {
      const method = wasm[name] as (...args: unknown[]) => unknown;
      this.originals.set(name, method);
      wasm[name] = method.constructor.name === 'AsyncFunction'
        ? (...args: unknown[]) => {
            try { return this.invoke(name, args); }
            catch (error) { return Promise.reject(error); }
          }
        : (...args: unknown[]) => this.invoke(
            name,
            args,
            name === 'allocateCallbackOutput' && this.callbackDepth > 0 ? this.callbackLease : null,
          );
    }
  }

  invoke(name: string, args: unknown[], lease: LeaseState | null = null): unknown {
    if (lease && !lease.live) throw this.unavailable();
    if (this.phase !== 'active' && !(lease && this.phase === 'closing')) throw this.unavailable();
    this.pending += 1;
    if (lease) lease.pending += 1;
    let result: unknown;
    try {
      result = this.continue(name, args);
    } catch (error) {
      this.finish(lease);
      throw error;
    }
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
      return Promise.resolve(result).finally(() => this.finish(lease));
    }
    this.finish(lease);
    return result;
  }

  continue(name: string, args: unknown[]): unknown {
    return this.originals.get(name)!.apply(this.wasm, args);
  }

  withContinuation<T>(callback: (scope: Record<string, unknown>) => T): T {
    const lease: LeaseState = { live: true, parent: true, pending: 0 };
    const scope: Record<string, unknown> = { deferredDispatcher: this.wasm.deferredDispatcher };
    for (const name of OPERATION_METHODS) {
      scope[name] = (...args: unknown[]) => this.invoke(name, args, lease);
    }
    const finish = (): void => {
      lease.parent = false;
      if (lease.pending === 0) lease.live = false;
    };
    let result: T;
    try {
      result = callback(scope);
    } catch (error) {
      finish();
      throw error;
    }
    if (result && typeof (result as unknown as PromiseLike<unknown>).then === 'function') {
      return Promise.resolve(result).finally(finish) as unknown as T;
    }
    finish();
    return result;
  }

  runCallback<T>(callback: (...args: unknown[]) => T, args: unknown[]): T {
    if (this.phase === 'closed') throw this.unavailable();
    const previousLease = this.callbackLease;
    const lease: LeaseState = { live: true, parent: true, pending: 0 };
    this.callbackLease = lease;
    this.pending += 1;
    this.callbackDepth += 1;
    try {
      return callback(...args);
    } finally {
      lease.live = false;
      this.callbackLease = previousLease;
      this.callbackDepth -= 1;
      this.finish();
    }
  }

  finish(lease: LeaseState | null = null): void {
    if (lease) {
      lease.pending -= 1;
      if (!lease.parent && lease.pending === 0) {
        setTimeout(() => { if (!lease.parent && lease.pending === 0) lease.live = false; }, 0);
      }
    }
    this.pending -= 1;
    if (this.pending === 0 && this.resolveIdle) {
      // 先让 Promise 延续提交迟到 operation 清理，再确认不存在途调用。
      setTimeout(() => { if (this.pending === 0) this.resolveIdle?.(); }, 0);
    }
  }

  teardown(): Promise<void> {
    if (this.phase === 'closed') return Promise.resolve();
    if (this.closing) return this.closing;
    this.phase = 'closing';
    this.evict();
    this.closing = Promise.resolve().then(async () => {
      try {
        if (this.pending !== 0) await new Promise<void>((resolve) => { this.resolveIdle = resolve; });
        if (this.cleanup) {
          const status = Number(await this.cleanup());
          if (status !== 0) throw this.wasm.toError(this.wasm.moduleName, status);
        }
      } catch (error) {
        if (error !== null && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'number') {
          throw error;
        }
        throw this.wasm.toError(this.wasm.moduleName, -999);
      } finally {
        this.phase = 'closed';
        this.resolveIdle = null;
      }
    });
    return this.closing;
  }
}
