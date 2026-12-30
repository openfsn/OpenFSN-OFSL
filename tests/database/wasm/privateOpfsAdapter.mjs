// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 仅供独立 DedicatedWorker 的 G0 验证，不是生产 SDK 或公开 SQLite 接口。

export async function installPrivateOpfs(bridge, urls) {
  if (!bridge || !urls || typeof WorkerGlobalScope === 'undefined'
      || !(globalThis instanceof DedicatedWorkerGlobalScope)) {
    throw new Error('database OPFS 验证需要受控 DedicatedWorker 和同实例桥');
  }
  for (const key of ['sqlite3ApiBootstrap', 'WhWasmUtilInstaller', 'Jaccwabyt']) {
    if (Object.hasOwn(globalThis, key)) throw new Error(`验证 Worker 已存在上游全局符号：${key}`);
  }
  const bootstrap = { initializers: [], initializersAsync: [] };
  const initializationMessages = [];
  const firstIo = {xOpen: null, xRead: null, xReadShort: null};
  let firstVfsMessage = null;
  let initializing = true;
  const describe = (value) => {
    try {
      if (typeof value === 'string') return value;
      if (value instanceof Error) return {
        name: typeof value.name === 'string' ? value.name : 'Error',
        message: typeof value.message === 'string' ? value.message : '',
        stack: typeof value.stack === 'string' ? value.stack : null,
      };
      if (typeof ErrorEvent !== 'undefined' && value instanceof ErrorEvent) return {
        name: 'ErrorEvent', message: typeof value.message === 'string' ? value.message : '',
        filename: typeof value.filename === 'string' ? value.filename : '',
        lineno: Number.isFinite(value.lineno) ? value.lineno : null,
        colno: Number.isFinite(value.colno) ? value.colno : null,
      };
    } catch { /* 诊断不得改变原 VFS 结果。 */ }
    return '[非字符串诊断值]';
  };
  const snapshot = () => ({initializationMessages: initializationMessages.slice(),
    firstIo: {...firstIo}, firstVfsMessage});
  globalThis.sqlite3ApiBootstrap = bootstrap;
  try {
    await import(urls.whwasmutilUrl);
    await import(urls.jaccwabytUrl);
    await import(urls.helperUrl);
    await import(urls.opfsUrl);
    if (typeof globalThis.WhWasmUtilInstaller !== 'function' || typeof globalThis.Jaccwabyt !== 'function') {
      throw new Error('SQLite 上游 JS 组件未正确加载');
    }
    const alloc = (size) => {
      const result = bridge.alloc(size);
      if (!result) throw new Error('SQLite 私有分配失败');
      return result;
    };
    const wasm = {memory: bridge.memory, exports: {__indirect_function_table: bridge.table},
      bigIntEnabled: true, alloc, dealloc: bridge.dealloc, realloc: bridge.realloc};
    globalThis.WhWasmUtilInstaller(wasm);
    const binder = globalThis.Jaccwabyt({heap: wasm.heap8u, alloc: wasm.alloc, dealloc: wasm.dealloc,
      bigIntEnabled: true, memberPrefix: '$'});
    const capi = {...bridge.constants};
    for (const definition of bridge.structs) capi[definition.name] = binder(definition);

    const pointer = (value) => typeof value === 'number' ? value : value?.pointer ?? 0;
    const withCString = (value, callback) => {
      if (value === null || value === undefined) return callback(0);
      if (typeof value === 'number') return callback(value);
      if (typeof value !== 'string') throw new Error('SQLite C 字符串参数无效');
      const p = wasm.allocCString(value);
      try { return callback(p); } finally { wasm.dealloc(p); }
    };
    capi.sqlite3_vfs_find = (name) => withCString(name, bridge.find);
    capi.sqlite3_vfs_register = (vfs, asDefault) => bridge.register(pointer(vfs), asDefault);
    capi.sqlite3_vfs_unregister = (vfs) => bridge.unregister(pointer(vfs));
    capi.sqlite3_uri_boolean = (name, key, defaultValue) =>
      withCString(key, (keyPtr) => bridge.uriBoolean(pointer(name), keyPtr, defaultValue));

    // 仅验证态观测 SQLite VFS 返回码；原回调及其参数、调用顺序和返回值保持不变。
    const diagnostics = new Int32Array(4);
    // 上游 helper 需要 StructType.installMethods；函数表及析构仍由上游 utility 管理。
    binder.StructType.prototype.installMethods = function(methods, applyArgcCheck) {
      const seen = new Map();
      for (const [name, method] of Object.entries(methods)) {
        const key = this.memberKey(name);
        if (seen.has(method)) {
          const prior = seen.get(method);
          if (this.memberSignature(name, true) !== this.memberSignature(prior, true)) {
            throw new Error('SQLite VFS 共用方法签名不一致');
          }
          this[key] = this[this.memberKey(prior)];
          continue;
        }
        let functionPointer;
        if (typeof method === 'number') {
          if (method && !wasm.functionEntry(method)) throw new Error('SQLite VFS 函数表地址无效');
          functionPointer = method;
        } else {
          if (typeof method !== 'function') throw new Error('SQLite VFS 方法无效');
          let implementation = applyArgcCheck ? (...args) => {
            if (args.length !== method.length) throw new Error('SQLite VFS 方法参数数量不一致');
            return method(...args);
          } : method;
          if (name === 'xLock' || name === 'xWrite') {
            const original = implementation;
            const index = name === 'xLock' ? 0 : 2;
            implementation = function(...args) {
              const rc = original.apply(this, args);
              diagnostics[index] += 1;
              if (rc) diagnostics[index + 1] = rc;
              return rc;
            };
          }
          if (name === 'xOpen' || name === 'xRead') {
            const original = implementation;
            implementation = function(...args) {
              try {
                const rc = original.apply(this, args);
                if (typeof rc === 'number' && rc !== 0) {
                  const key = name === 'xRead' && rc === capi.SQLITE_IOERR_SHORT_READ ? 'xReadShort' : name;
                  if (!firstIo[key]) firstIo[key] = {kind: key === 'xReadShort' ? 'short-read' : 'return-code', rc};
                }
                return rc;
              } catch (error) {
                if (!firstIo[name]) firstIo[name] = {kind: 'exception', error: describe(error)};
                throw error;
              }
            };
          }
          functionPointer = wasm.installFunction(implementation, this.memberSignature(name, true));
          this.addOnDispose(() => wasm.uninstallFunction(functionPointer));
        }
        this[key] = functionPointer;
        seen.set(method, name);
      }
      return this;
    };

    const toss = (...args) => { throw new Error(args.join(' ')); };
    const capture = (level, args) => {
      try {
        if (initializing) initializationMessages.push({level, args: args.map(describe)});
        else if (level === 'error' && !firstVfsMessage) firstVfsMessage = {level, args: args.map(describe)};
      } catch { /* 记录失败不能影响 VFS。 */ }
      try { console[level]('[SQLite OPFS]', ...args); } catch { /* 控制台不可用不影响 VFS。 */ }
    };
    const sqlite3 = {wasm, capi, StructBinder: binder, util: {toss, toss3: toss},
      config: {error: (...args) => capture('error', args),
        warn: (...args) => capture('warn', args), log() {}},
      scriptInfo: {sqlite3Dir: new URL('./', urls.proxyDirectoryUrl).href}};
    for (const initialize of bootstrap.initializers) initialize(sqlite3);
    for (const initialize of bootstrap.initializersAsync) await initialize(sqlite3);
    initializing = false;
    // 上游可吞掉安装失败，且注册和根目录检查之间存在失败窗口；未满足两项均不可使用。
    if (!capi.sqlite3_vfs_find('opfs') || !sqlite3.opfs?.rootDirectory) {
      throw new Error('SQLite 标准 OPFS VFS 未完全就绪');
    }
    const sqliteSourceId = wasm.cstrToJs(bridge.sourceId());
    bridge.markReady();
    return Object.freeze({sqliteSourceId, resetDiagnostics() { diagnostics.fill(0); firstIo.xOpen = firstIo.xRead = firstIo.xReadShort = null; firstVfsMessage = null; },
      diagnostics() { return {xLockCalls: diagnostics[0], xLockError: diagnostics[1],
        xWriteCalls: diagnostics[2], xWriteError: diagnostics[3], ...snapshot()}; },
      probe(path, readOnly = false) {
      if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\0')) {
        throw new Error('验证数据库路径无效');
      }
      return withCString(path, (p) => bridge.probe(p, readOnly ? 1 : 0));
    }, createTestAuthority(path) {
      if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\0')) {
        throw new Error('验证数据库路径无效');
      }
      const buffer = wasm.alloc(104);
      try {
        const status = withCString(path, (p) => bridge.authorityStart(p, buffer, buffer + 96));
        if (status !== 0) throw new Error(`测试 authority 初始化失败：${status}`);
        const bytes = wasm.heap8u().slice(buffer, buffer + 96);
        const generation = new DataView(wasm.memory.buffer).getBigUint64(buffer + 96, true);
        const authority = bytes.slice(0, 32), owner = bytes.slice(32, 64), grant = bytes.slice(64, 96);
        bytes.fill(0);
        let stopped = false;
        return {authority, owner, grant, generation, stop() {
          if (stopped) return;
          stopped = true;
          const result = bridge.authorityStop();
          authority.fill(0); owner.fill(0); grant.fill(0);
          if (result !== 0) throw new Error(`测试 authority 清理失败：${result}`);
        }};
      } finally {
        wasm.heap8u().fill(0, buffer, buffer + 104);
        wasm.dealloc(buffer);
      }
    }});
  } catch (error) {
    const failure = error && typeof error === 'object' ? error : new Error(String(error));
    try { failure.opfsDiagnostics = snapshot(); } catch { /* 保留原始异常。 */ }
    throw failure;
  } finally {
    delete globalThis.sqlite3ApiBootstrap;
    delete globalThis.WhWasmUtilInstaller;
    delete globalThis.Jaccwabyt;
  }
}
