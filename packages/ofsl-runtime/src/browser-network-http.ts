// 标准 Web Fetch / ReadableStream 驱动的 network_http 浏览器适配器。

import { NetworkProviderError } from './network-provider.js';
import { allocateBrowserNetworkHandle } from './browserNetworkHandle.js';
import {
  assertNetworkOperationPermission,
  normalizeNetworkPermissionScopes,
  registerBrowserNetworkAdapter,
} from './browserNetworkPermissions.js';
import { getValidatedContextInputHandle } from './contextInput.js';
import {
  JAR_PERMS,
  MAX_OP_BYTES,
  MAX_PAYLOAD_BYTES,
  MAX_UINT64,
  PROVIDER_AUTO,
  PROVIDER_BROWSER,
  REDIRECT_FOLLOW,
  asBytes,
  buildExecuteForm,
  busy,
  decodeJson,
  encodeJson,
  exhausted,
  inv,
  isStreamingMethod,
  makeHead,
  newAbort,
  parseLength,
  parseMultipartFields,
  parseOpts,
  parseReq,
  permErr,
  readBody,
  timeoutErr,
  toFormData,
  toHandle,
  toU32,
  uninit,
  unsup,
} from './browserNetworkHttpHelpers.js';
import type { ExState, Op, Opts, Req, RequestStreamState } from './browserNetworkHttpHelpers.js';
import type { BrowserNetworkHttpModuleFactoryOptions, RawWasmInstanceLike } from './runtimeTypes.js';

const MAX_WASM_BUFFERED_BYTES = 16 * 1024 * 1024;

// 浏览器协作取消注册表（联动 AbortController 与 MAX_UINT64 哨兵）。
const cancelIds = new Set<bigint>();
const cancelCtrls = new Map<bigint, Set<AbortController>>();

export function triggerBrowserNetworkCancelId(id: bigint): void {
  if (id === 0n) return;
  cancelIds.add(id);
  const s = cancelCtrls.get(id);
  if (s) {
    for (const c of s) c.abort();
    cancelCtrls.delete(id);
  }
}

export function clearBrowserNetworkCancelId(id: bigint): void {
  cancelIds.delete(id);
  cancelCtrls.delete(id);
}

export function isBrowserNetworkCancelIdTriggered(id: bigint | null): boolean {
  return id !== null && id !== 0n && (id === MAX_UINT64 || cancelIds.has(id));
}

export function createBrowserNetworkHttpModuleFactory(
  options: BrowserNetworkHttpModuleFactoryOptions = {},
): (factoryOptions?: Record<string, unknown>) => RawWasmInstanceLike {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('browser network HTTP options must be an object');
  }
  return (factoryOptions: Record<string, unknown> = {}) => {
    const provider = new BrowserNetworkHttpProvider(options);
    const instance: RawWasmInstanceLike = {
      exports: {
        memory: { buffer: new ArrayBuffer(0) },
        ofsn_context_destroy(handle: unknown) {
          provider.destroyContext(handle);
          return 0;
        },
      },
      __ofslFactoryOptions: factoryOptions,
    };
    return registerBrowserNetworkAdapter(instance, provider);
  };
}

export class BrowserNetworkHttpProvider {
  #contexts = new Map<number, Set<string>>();
  #operations = new Map<number, Op>();
  #exchanges = new Map<number, ExState>();
  readonly fetch: typeof globalThis.fetch | undefined;

  constructor(options: BrowserNetworkHttpModuleFactoryOptions = {}) {
    this.fetch = options.fetch ?? globalThis.fetch?.bind(globalThis);
  }

  // 诊断计数（用于单测验证交换句柄与取消控制器绑定零泄漏）。
  getActiveCounts(): { contexts: number; operations: number; exchanges: number; cancelBindings: number } {
    let cancelBindings = 0;
    for (const set of cancelCtrls.values()) cancelBindings += set.size;
    return {
      contexts: this.#contexts.size,
      operations: this.#operations.size,
      exchanges: this.#exchanges.size,
      cancelBindings,
    };
  }

  createContext(permissions: unknown): number {
    const scopes = normalizeNetworkPermissionScopes(permissions, inv);
    const handle = allocateBrowserNetworkHandle();
    this.#contexts.set(handle, scopes);
    return handle;
  }

  destroyContext(handle: unknown): number {
    if (!this.#contexts.delete(toHandle(handle))) throw uninit('权限上下文已释放');
    return 0;
  }

  async callNoHandle(fn: string, inputs: unknown[]): Promise<unknown> {
    const args = inputs.slice(1);
    if (fn in JAR_PERMS) {
      this._perm(getValidatedContextInputHandle(inputs?.[0]), JAR_PERMS[fn]);
      throw unsup('标准 Web 不支持原生 HTTP Cookie Jar');
    }
    const routes: Record<string, [string, (a: unknown[]) => unknown]> = {
      ofsn_http_execute: ['execute', (a) => this._startExecute(a)],
      ofsn_http_multipart_execute: ['execute', (a) => this._startMultipart(a)],
      ofsn_http_proxy_execute: ['execute', () => { throw unsup('浏览器安全沙箱禁止自定义 HTTP 代理与底层传输选项'); }],
      ofsn_http_open: ['open', (a) => this._startOpen(a)],
      ofsn_http_exchange_info: ['info', (a) => this._exchangeInfo(a)],
      ofsn_http_exchange_progress_info: ['read', (a) => this._exchangeProgress(a)],
      ofsn_http_exchange_read: ['read', (a) => this._startRead(a)],
      ofsn_http_exchange_write: ['write', (a) => this._startWrite(a)],
      ofsn_http_exchange_cancel: ['cancel', (a) => this._cancelExFromInputs(a)],
    };
    const route = routes[fn];
    if (route) {
      this._perm(getValidatedContextInputHandle(inputs?.[0]), route[0]);
      return route[1](args);
    }
    if (fn.endsWith('_info')) throw unsup(`浏览器 HTTP Provider 不支持 ${fn}`);
    const handle = inputs?.[0];
    if (fn.endsWith('_operation_poll')) {
      await this._doneOp(handle);
      return { state: 1 };
    }
    if (fn.endsWith('_operation_cancel')) return this._cancelOp(handle);
    if (fn === 'ofsn_http_open_operation_take_exchange') return (await this._doneOp(handle)).result?.exchange;
    if (fn === 'ofsn_http_exchange_write_operation_take_scalar') return (await this._doneOp(handle)).result?.written;
    throw unsup(`浏览器 HTTP Provider 不支持 ${fn}`);
  }

  async callBytesVector(fn: string, handle: unknown): Promise<Uint8Array> {
    const op = await this._doneOp(handle);
    if (fn === 'ofsn_http_execute_operation_take_head_json' || fn === 'ofsn_http_multipart_execute_operation_take_info_json') {
      return encodeJson({ head: op.result?.head });
    }
    if (fn === 'ofsn_http_execute_operation_take_body_bytes' || fn === 'ofsn_http_multipart_execute_operation_take_payload_bytes') {
      return new Uint8Array(op.result?.body as Uint8Array);
    }
    if (fn === 'ofsn_http_exchange_read_operation_take_info_json') return encodeJson({ end: op.result?.end });
    if (fn === 'ofsn_http_exchange_read_operation_take_body_bytes') return new Uint8Array(op.result?.data as Uint8Array);
    throw unsup(`浏览器 HTTP Provider 不支持 ${fn}`);
  }

  async destroyHandle(fn: string, handle: unknown): Promise<void> {
    if (fn.endsWith('_operation_destroy')) {
      const k = toHandle(handle);
      const op = this.#operations.get(k);
      if (op) {
        if (!op.completed) {
          op.cancelled = true;
          op.controller.abort();
        }
        this._unbindCancel(op.cancelId, op.controller);
      }
      this.#operations.delete(k);
      return;
    }
    if (fn === 'ofsn_http_exchange_destroy') {
      const ex = this._getEx(handle);
      await this._cancelEx(ex);
      ex.disposed = true;
      this.#exchanges.delete(ex.handle);
      return;
    }
    throw unsup(`浏览器 HTTP Provider 不支持 ${fn}`);
  }

  private _startExecute(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 3) throw inv('HTTP.execute 参数不完整');
    const req = parseReq(decodeJson(inputs[0]), false);
    const body = asBytes(inputs[1], 'HTTP request body');
    if (body.byteLength > MAX_PAYLOAD_BYTES) throw exhausted('HTTP request body 超过 16 MiB');
    const opts = parseOpts(decodeJson(inputs[2]), false, MAX_WASM_BUFFERED_BYTES);
    this._assertReqOpts(req, opts);
    if (isBrowserNetworkCancelIdTriggered(opts.cancelId)) throw uninit('HTTP execute 已因 cancelId 取消');
    const form = buildExecuteForm(req, body);
    return this._launchOp(opts.timeoutMs, opts.cancelId, (op) => this._exec(op, req, form ?? body, opts));
  }

  private _startMultipart(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 3) throw inv('HTTP.executeMultipart 参数不完整');
    const req = parseReq(decodeJson(inputs[0]), false);
    if (req.body !== null) throw inv('executeMultipart request 不得另含 body');
    const fields = parseMultipartFields(decodeJson(inputs[1]));
    const opts = parseOpts(decodeJson(inputs[2]), false, MAX_WASM_BUFFERED_BYTES);
    this._assertReqOpts(req, opts);
    if (isBrowserNetworkCancelIdTriggered(opts.cancelId)) throw uninit('HTTP executeMultipart 已因 cancelId 取消');
    const form = toFormData(req, fields);
    return this._launchOp(opts.timeoutMs, opts.cancelId, (op) => this._exec(op, req, form, opts));
  }

  private _launchOp(
    timeoutMs: number,
    cancelId: bigint | null,
    run: (op: Op) => Promise<Record<string, unknown>>,
  ): number {
    const op = this._newOp(cancelId);
    this._bindCancel(cancelId, op);
    op.promise = this._withTimeout(op, () => run(op), timeoutMs).finally(() => {
      this._unbindCancel(cancelId, op.controller);
    });
    // 防止调用方尚未 poll/take 前后台拒绝触发 UnhandledPromiseRejection。
    op.promise.catch(() => {});
    return op.handle!;
  }

  private _startOpen(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 2) throw inv('HTTP.open 参数不完整');
    const req = parseReq(decodeJson(inputs[0]), true);
    const opts = parseOpts(decodeJson(inputs[1]), true, MAX_WASM_BUFFERED_BYTES);
    this._assertReqOpts(req, opts);
    if (isBrowserNetworkCancelIdTriggered(opts.cancelId)) throw uninit('HTTP open 已因 cancelId 取消');
    const ex = this._newEx(req, opts.maxBufferedBytes, opts.cancelId);
    let op: Op | null = null;
    try {
      const openOp = this._newOp(opts.cancelId);
      op = openOp;
      ex.openOperation = openOp;
      if (isStreamingMethod(req.method)) {
        const fetchOp = this._newTransportOp(opts.cancelId);
        fetchOp.onTimeout = () => this._cancelEx(ex);
        this._bindCancel(opts.cancelId, fetchOp);
        ex.fetchOperation = fetchOp;
        ex.responsePromise = this._withTimeout(fetchOp, () => this._fetch(fetchOp, req, opts, ex), opts.timeoutMs)
          .finally(() => { this._unbindCancel(opts.cancelId, fetchOp.controller); });
        ex.responsePromise.catch(() => {});
        openOp.promise = Promise.resolve({ exchange: ex.handle });
      } else {
        openOp.onTimeout = () => this._cancelEx(ex);
        this._bindCancel(opts.cancelId, openOp);
        ex.responsePromise = this._withTimeout(openOp, () => this._fetch(openOp, req, opts, ex), opts.timeoutMs)
          .finally(() => { this._unbindCancel(opts.cancelId, openOp.controller); });
        ex.responsePromise.catch(() => {});
        openOp.promise = ex.responsePromise.then(
          (res) => {
            this._recordRes(ex, res);
            return { exchange: ex.handle };
          },
          async (e) => {
            await this._cancelEx(ex);
            ex.disposed = true;
            this.#exchanges.delete(ex.handle);
            throw e;
          },
        );
      }
      openOp.promise.catch(() => {});
      return openOp.handle!;
    } catch (e) {
      this._unbindCancel(opts.cancelId, ex.fetchOperation?.controller);
      this._unbindCancel(opts.cancelId, op?.controller);
      ex.disposed = true;
      this.#exchanges.delete(ex.handle);
      if (op?.handle !== undefined) this.#operations.delete(op.handle);
      throw e;
    }
  }

  private _startRead(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 3) throw inv('HTTPExchange.read 参数不完整');
    const ex = this._getEx(inputs[0]);
    const maxBytes = toU32(inputs[1], 'maxBytes');
    if (maxBytes > MAX_OP_BYTES) throw exhausted('HTTP read maxBytes 超过 1 MiB');
    const opts = parseOpts(decodeJson(inputs[2]), false, MAX_WASM_BUFFERED_BYTES);
    this._assertProvider(opts.provider);
    const op = this._newOp(null);
    op.onTimeout = () => this._cancelEx(ex);
    op.promise = this._withTimeout(op, () => this._readEx(ex, maxBytes), opts.timeoutMs);
    op.promise.catch(() => {});
    return op.handle!;
  }

  private _startWrite(inputs: unknown[]): number {
    if (!Array.isArray(inputs) || inputs.length !== 4) throw inv('HTTPExchange.write 参数不完整');
    const ex = this._getEx(inputs[0]);
    const chunk = asBytes(inputs[1], 'HTTP request chunk');
    if (chunk.byteLength > MAX_OP_BYTES) throw exhausted('HTTP write chunk 超过 1 MiB');
    if (typeof inputs[2] !== 'boolean') throw inv('HTTP request end 必须是 bool');
    const opts = parseOpts(decodeJson(inputs[3]), false, MAX_WASM_BUFFERED_BYTES);
    this._assertProvider(opts.provider);
    const op = this._newOp(null);
    op.onTimeout = () => this._cancelEx(ex);
    op.promise = this._withTimeout(op, () => this._writeEx(ex, chunk, inputs[2] as boolean), opts.timeoutMs);
    op.promise.catch(() => {});
    return op.handle!;
  }

  private async _exchangeInfo(inputs: unknown[]): Promise<Uint8Array> {
    if (!Array.isArray(inputs) || inputs.length !== 1) throw inv('HTTPExchange.info 参数不完整');
    const ex = this._getEx(inputs[0]);
    await this._ensureRes(ex);
    return encodeJson(ex.head);
  }

  private _exchangeProgress(inputs: unknown[]): Uint8Array {
    if (!Array.isArray(inputs) || inputs.length !== 1) throw inv('HTTPExchange.progress 参数不完整');
    const ex = this._getEx(inputs[0]);
    const drained = ex.requestStream === null
      || (ex.requestStream.closed && ex.requestStream.chunks.length === 0 && ex.uploadedBytes === ex.uploadBytesWritten);
    return encodeJson({
      uploadedBytes: ex.uploadedBytes,
      uploadTotalBytes: ex.uploadTotalBytes,
      downloadedBytes: ex.downloadedBytes,
      downloadTotalBytes: ex.downloadTotalBytes,
      done: ex.downloadDone && drained,
    });
  }

  private async _cancelExFromInputs(inputs: unknown[]): Promise<void> {
    if (!Array.isArray(inputs) || inputs.length !== 1) throw inv('HTTPExchange.cancel 参数不完整');
    await this._cancelEx(this._getEx(inputs[0]));
  }

  private async _exec(op: Op, req: Req, body: Uint8Array | FormData, opts: Opts): Promise<Record<string, unknown>> {
    const res = await this._fetch(op, req, opts, null, body);
    const payload = await readBody(res, opts.maxResponseBytes ?? MAX_PAYLOAD_BYTES, op);
    return { head: makeHead(res), body: payload };
  }

  private async _fetch(
    op: Op,
    req: Req,
    opts: Opts,
    ex: ExState | null = null,
    body: Uint8Array | FormData | null = null,
  ): Promise<Response> {
    if (typeof this.fetch !== 'function') throw unsup('当前宿主未提供 Fetch API');
    const headers: Array<[string, string]> = req.headers ? req.headers.entries.map(({ name, value }) => [name, value]) : [];
    if (opts.range !== null) {
      headers.push(['range', opts.range.end !== null ? `bytes=${opts.range.start}-${opts.range.end}` : `bytes=${opts.range.start}-`]);
    }
    const init: RequestInit & { duplex?: string } = {
      method: req.method,
      headers: headers.length > 0 ? headers : undefined,
      redirect: opts.redirect === REDIRECT_FOLLOW ? 'follow' : 'manual',
      signal: op.controller.signal,
    };
    if (!ex && body !== null) {
      if (body instanceof Uint8Array) {
        if (body.byteLength > 0) init.body = new Uint8Array(body) as unknown as BodyInit;
      } else {
        init.body = body;
      }
    }
    if (ex && isStreamingMethod(req.method)) {
      if (typeof ReadableStream !== 'function') throw unsup('当前宿主未提供 ReadableStream API');
      const s: RequestStreamState = { controller: null, closed: false, cancelled: false, chunks: [], pendingPull: null };
      ex.requestStream = s;
      init.body = new ReadableStream<Uint8Array>({
        start(c) { s.controller = c; },
        pull(c) {
          if (s.cancelled) return;
          const next = s.chunks.shift();
          if (next) {
            c.enqueue(next);
            ex.uploadedBytes += BigInt(next.byteLength);
            return;
          }
          if (s.closed) {
            c.close();
            return;
          }
          return new Promise<void>((r) => { s.pendingPull = r; });
        },
        cancel() {
          s.cancelled = true;
          s.closed = true;
          s.chunks.length = 0;
          if (s.pendingPull) {
            const resume = s.pendingPull;
            s.pendingPull = null;
            resume();
          }
        },
      }, { highWaterMark: 0 });
      init.duplex = 'half';
    }
    try {
      const res = await this.fetch(req.url, init);
      if (!res || typeof res !== 'object') throw unsup('Fetch 返回了无效 Response');
      return res;
    } catch (error) {
      if (error instanceof NetworkProviderError) throw error;
      if (op.timedOut) throw timeoutErr();
      if (op.cancelled || op.controller.signal.aborted || (error as { name?: string } | null)?.name === 'AbortError') {
        throw uninit('HTTP 操作已取消');
      }
      throw unsup(`Fetch 请求失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async _readEx(ex: ExState, maxBytes: number): Promise<Record<string, unknown>> {
    await this._ensureRes(ex);
    if (maxBytes === 0) return { data: new Uint8Array(), end: false };
    if (!ex.reader && ex.response?.body?.getReader) ex.reader = ex.response.body.getReader();
    if (!ex.reader) {
      ex.downloadDone = true;
      return { data: new Uint8Array(), end: true };
    }
    if (ex.pending.byteLength > 0) {
      const data = ex.pending.slice(0, maxBytes);
      ex.pending = ex.pending.slice(data.byteLength);
      ex.downloadedBytes += BigInt(data.byteLength);
      return { data, end: false };
    }
    let res: ReadableStreamReadResult<Uint8Array>;
    try {
      res = await ex.reader.read();
    } catch {
      if (ex.cancelled) throw uninit('HTTP exchange 已取消');
      throw unsup('读取 Fetch ReadableStream 失败');
    }
    if (res.done) {
      ex.downloadDone = true;
      return { data: new Uint8Array(), end: true };
    }
    const val = asBytes(res.value, 'Fetch response chunk');
    const data = val.slice(0, maxBytes);
    ex.pending = val.slice(data.byteLength);
    ex.downloadedBytes += BigInt(data.byteLength);
    return { data, end: false };
  }

  private async _writeEx(ex: ExState, chunk: Uint8Array, end: boolean): Promise<Record<string, unknown>> {
    if (ex.cancelled || ex.requestStream?.cancelled || isBrowserNetworkCancelIdTriggered(ex.cancelId)) {
      await this._cancelEx(ex);
      throw uninit('HTTP exchange 已取消');
    }
    const s = ex.requestStream;
    if (!s?.controller || s.closed) throw unsup('当前 HTTP exchange 不支持 streaming write');
    const copy = new Uint8Array(chunk);
    const queued = ex.uploadBytesWritten - ex.uploadedBytes;
    const limit = BigInt(ex.maxBufferedBytes);
    if (queued >= limit || BigInt(copy.byteLength) > limit - queued) {
      throw busy('HTTP request body 达到背压高水位');
    }
    if (BigInt(copy.byteLength) > MAX_UINT64 - ex.uploadBytesWritten) throw exhausted('HTTP request body 超出 uint64');
    ex.uploadBytesWritten += BigInt(copy.byteLength);
    if (copy.byteLength > 0) s.chunks.push(copy);
    if (end) {
      s.closed = true;
      ex.uploadTotalBytes = ex.uploadBytesWritten;
    }
    if (s.pendingPull) {
      const resume = s.pendingPull;
      s.pendingPull = null;
      if (s.cancelled) {
        resume();
        await this._cancelEx(ex);
        throw uninit('HTTP exchange 上传流已取消');
      }
      const next = s.chunks.shift();
      if (next) {
        try {
          s.controller.enqueue(next);
          ex.uploadedBytes += BigInt(next.byteLength);
        } catch {
          s.cancelled = true;
          s.closed = true;
          resume();
          await this._cancelEx(ex);
          throw uninit('HTTP exchange 上传流已取消');
        }
      } else if (s.closed) {
        try { s.controller.close(); } catch { /* 幂等关闭 */ }
      }
      resume();
    }
    if (end) await this._ensureRes(ex);
    return { written: BigInt(chunk.byteLength) };
  }

  private async _ensureRes(ex: ExState): Promise<Response> {
    if (ex.cancelled || ex.disposed || isBrowserNetworkCancelIdTriggered(ex.cancelId)) {
      await this._cancelEx(ex);
      throw uninit('HTTP exchange 已取消');
    }
    if (!ex.response) {
      ex.response = await ex.responsePromise!;
      this._recordRes(ex, ex.response);
    }
    return ex.response;
  }

  private _recordRes(ex: ExState, res: Response): void {
    ex.response = res;
    ex.head = makeHead(res);
    ex.downloadTotalBytes = parseLength(res.headers.get('content-length'));
    if (!res.body) ex.downloadDone = true;
  }

  private _newEx(request: Req, maxBufferedBytes: number, cancelId: bigint | null): ExState {
    const handle = allocateBrowserNetworkHandle();
    const ex: ExState = {
      handle,
      request,
      response: null,
      responsePromise: null,
      head: null,
      reader: null,
      pending: new Uint8Array(),
      requestStream: null,
      uploadedBytes: 0n,
      uploadBytesWritten: 0n,
      uploadTotalBytes: isStreamingMethod(request.method) ? null : 0n,
      downloadedBytes: 0n,
      downloadTotalBytes: null,
      downloadDone: false,
      maxBufferedBytes,
      cancelId,
      cancelled: false,
      disposed: false,
    };
    this.#exchanges.set(handle, ex);
    return ex;
  }

  private _bindCancel(id: bigint | null, op: Op): void {
    if (id === null || id === 0n) return;
    if (isBrowserNetworkCancelIdTriggered(id)) {
      op.cancelled = true;
      op.controller.abort();
      return;
    }
    op.controller.signal.addEventListener('abort', () => { op.cancelled = true; }, { once: true });
    let s = cancelCtrls.get(id);
    if (!s) {
      s = new Set();
      cancelCtrls.set(id, s);
    }
    s.add(op.controller);
  }

  private _unbindCancel(id: bigint | null, controller: AbortController | undefined): void {
    if (id === null || id === 0n || !controller) return;
    const s = cancelCtrls.get(id);
    if (!s) return;
    s.delete(controller);
    if (s.size === 0) cancelCtrls.delete(id);
  }

  private _newOp(cancelId: bigint | null): Op {
    const op = this._newTransportOp(cancelId);
    op.handle = allocateBrowserNetworkHandle();
    this.#operations.set(op.handle, op);
    return op;
  }

  private _newTransportOp(cancelId: bigint | null): Op {
    return {
      controller: newAbort(),
      cancelId,
      promise: null,
      result: null,
      completed: false,
      cancelled: false,
      timedOut: false,
      onTimeout: null,
    };
  }

  private async _doneOp(handle: unknown): Promise<Op> {
    const op = this.#operations.get(toHandle(handle));
    if (!op) throw uninit('异步 HTTP 操作已释放');
    if (!op.completed) {
      try {
        op.result = (await op.promise) as Record<string, unknown>;
        op.completed = true;
      } catch (e) {
        op.completed = true;
        throw e;
      }
    }
    return op;
  }

  private async _cancelOp(handle: unknown): Promise<void> {
    const op = this.#operations.get(toHandle(handle));
    if (!op) throw uninit('异步 HTTP 操作已释放');
    op.cancelled = true;
    op.controller.abort();
    this._unbindCancel(op.cancelId, op.controller);
    if (op.onTimeout) await op.onTimeout();
  }

  private async _cancelEx(ex: ExState): Promise<void> {
    this._unbindCancel(ex.cancelId, ex.fetchOperation?.controller);
    this._unbindCancel(ex.cancelId, ex.openOperation?.controller);
    if (ex.cancelled) return;
    ex.cancelled = true;
    ex.fetchOperation?.controller.abort();
    const rs = ex.requestStream;
    if (rs) {
      rs.cancelled = true;
      rs.chunks.length = 0;
      if (rs.controller && !rs.closed) {
        rs.closed = true;
        try { rs.controller.error(new Error('HTTP exchange cancelled')); } catch { /* 幂等结束 */ }
      }
      rs.closed = true;
      if (rs.pendingPull) {
        const resume = rs.pendingPull;
        rs.pendingPull = null;
        resume();
      }
    }
    if (ex.reader?.cancel) {
      try { await ex.reader.cancel(); } catch { /* Abort 忽略底层流错误 */ }
    }
  }

  private _getEx(h: unknown): ExState {
    const ex = this.#exchanges.get(toHandle(h));
    if (!ex || ex.disposed) throw uninit('HTTP exchange 已释放');
    return ex;
  }

  private _perm(h: number | bigint, op: string): void {
    const s = this.#contexts.get(toHandle(h));
    if (!s) throw uninit('权限上下文已释放');
    assertNetworkOperationPermission(s, 'network_http', op, permErr);
  }

  private _assertProvider(p: number | null | undefined): void {
    if (p == null || p === PROVIDER_AUTO || p === PROVIDER_BROWSER) return;
    throw unsup('浏览器 Fetch Provider 不支持请求的 provider mode');
  }

  private _assertReqOpts(req: Req, opts: Opts): void {
    this._assertProvider(opts.provider);
    if (opts.trustRef !== null) throw unsup('标准 Web Fetch 不支持注入自定义 trustRef');
    if (opts.range !== null && req.headers?.entries.some((e) => e.name.toLowerCase() === 'range')) {
      throw inv('HTTP structured range 与 Range header 冲突');
    }
  }

  private _withTimeout<T>(op: Op, task: () => Promise<T>, timeoutMs: number): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const done = <V>(cb: (v: V) => void, v: V): void => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        cb(v);
      };
      timer = setTimeout(() => {
        op.timedOut = true;
        op.cancelled = true;
        op.controller.abort();
        Promise.resolve(op.onTimeout?.()).catch(() => {});
        done(reject, timeoutErr());
      }, Math.max(0, deadline - Date.now()));
      Promise.resolve().then(task).then((v) => done(resolve, v), (e) => done(reject, e));
    });
  }
}
