// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 每个验证 Worker 只创建一个 database WASM；不向外传递桥、Context 或句柄。
import createDatabase from '/database.js';
import { installPrivateOpfs } from '/privateOpfsAdapter.mjs';
import { encodeOfslCanonicalJson, loadOfslWasm } from '/runtime/index.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// 与生成 SDK 相同的 operation start/poll/take/destroy；不重写数据库语义。
async function generatedOperation(runtime, name, inputs, resource = false) {
  return runtime.call(async function() {
    const handle = await this.callNoHandle(name, inputs, {kind: 'resource'});
    if (!handle) throw new Error(`${name} 未返回 operation`);
    try {
      let state = await this.callNoHandle(`${name}_operation_poll`, [handle],
        {outputs: [{name: 'state', kind: 'int32'}]});
      while (state.state === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        state = await this.callNoHandle(`${name}_operation_poll`, [handle],
          {outputs: [{name: 'state', kind: 'int32'}]});
      }
      const output = resource
        ? await this.callNoHandle(`${name}_operation_take_session`, [handle], {kind: 'resource'})
        : JSON.parse(decoder.decode(await this.callBytesVector(`${name}_operation_take_json`, handle, [])));
      if (state.state !== 1) throw new Error(`${name} operation 未进入 READY：${state.state}`);
      return output;
    } finally { await this.destroyHandle(`${name}_operation_destroy`, handle); }
  });
}

async function runGeneratedCore(module, opfs, path, readOnly) {
  const [idlResponse, vectorsResponse] = await Promise.all([fetch('/database-idl.json'), fetch('/database-smoke.json')]);
  if (!idlResponse.ok || !vectorsResponse.ok) throw new Error('数据库 IDL 或共享 smoke 向量读取失败');
  const [idl, vectors] = await Promise.all([idlResponse.json(), vectorsResponse.json()]);
  const vector = vectors.find((item) => item.id === 'sqlite-file-persists-after-dispose-and-reopen');
  if (!vector) throw new Error('数据库共享 smoke 向量缺失');
  const step = (id) => {
    const found = vector.steps.find((item) => item.id === id);
    if (!found) throw new Error(`数据库 smoke 步骤缺失：${id}`);
    return found.input.args;
  };
  const codec = {types: idl.types, profile: 'v2'};
  const encode = (type, value) => encoder.encode(encodeOfslCanonicalJson(type, value, codec));
  const parametersType = {type: 'array', items: {type: 'NamedParameter'}};
  const optionsType = {type: 'optional', item: {type: 'OpenOptions'}};
  const parameters = (items) => items.map((item) => ({...item, value: {...item.value,
    int64Value: item.value.int64Value?.$ofslI64 === undefined
      ? item.value.int64Value : BigInt(item.value.int64Value.$ofslI64)}}));
  const open = step(readOnly ? 'open-read' : 'open-write');
  const runtime = await loadOfslWasm('database', {instance: module, noCache: true});
  let authority, context, session, failure, result;

  const operation = (name, inputs, resource) => generatedOperation(runtime, name, inputs, resource);
  try {
    authority = opfs.createTestAuthority(path);
    context = await runtime.bindVerifiedContext(authority.authority, authority.owner, authority.grant, authority.generation);
    session = await operation('ofsn_database_session_open',
      [context, encoder.encode(open.logicalDatabaseId), encode(optionsType, open.options)], true);
    if (!session) throw new Error('生成 database open 未返回 Session');
    result = {vectorId: vector.id};
    if (!readOnly) {
      const schema = step('schema');
      result.schema = await operation('ofsn_schema_execute', [context, session,
        encoder.encode(schema.sql), encode(parametersType, parameters(schema.parameters))], false);
      const write = step('write-bound-value');
      result.write = await operation('ofsn_database_session_execute', [context, session,
        encoder.encode(write.sql), encode(parametersType, parameters(write.parameters))], false);
    }
    const query = step(readOnly ? 'read-after-reopen' : 'read-bound-value');
    result.query = await operation('ofsn_database_session_query', [context, session,
      encoder.encode(query.sql), encode(parametersType, parameters(query.parameters))], false);
  } catch (error) { failure = error; }
  for (const cleanup of [
    async () => { if (session) { await runtime.destroyHandle('ofsn_database_session_destroy', session); result.disposed = true; } },
    async () => { if (context) await context.destroy(); },
    async () => { if (authority) authority.stop(); },
    async () => runtime.teardown(),
  ]) {
    try { await cleanup(); } catch (error) { if (!failure) failure = error; }
  }
  if (failure) throw failure;
  return result;
}

async function closeLive(state) {
  if (state.bridge.cleanupStatus()) throw new Error(`后台清理失败：${state.bridge.cleanupStatus()}`);
  let failure;
  for (const cleanup of [
    async () => { if (state.secondSession) { await state.runtime.destroyHandle('ofsn_database_session_destroy', state.secondSession); state.secondSession = null; } },
    async () => { if (state.session) { await state.runtime.destroyHandle('ofsn_database_session_destroy', state.session); state.session = null; } },
    async () => { if (state.context) await state.context.destroy(); },
    async () => { if (state.authority) state.authority.stop(); },
    async () => state.runtime.teardown(),
  ]) {
    try { await cleanup(); } catch (error) { if (!failure) failure = error; }
  }
  if (failure) throw failure;
}

async function initializeLive(module, opfs, bridge, path) {
  const response = await fetch('/database-idl.json');
  if (!response.ok) throw new Error('数据库 IDL 读取失败');
  const idl = await response.json();
  const runtime = await loadOfslWasm('database', {instance: module, noCache: true});
  const state = {runtime, opfs, bridge, authority: null, context: null, session: null, secondSession: null,
    encode(type, value) { return encoder.encode(encodeOfslCanonicalJson(type, value, {types: idl.types, profile: 'v2'})); }};
  try {
    state.authority = opfs.createTestAuthority(path);
    const auth = state.authority;
    state.context = await runtime.bindVerifiedContext(auth.authority, auth.owner, auth.grant, auth.generation);
    return state;
  } catch (error) {
    try { await closeLive(state); } catch (cleanupError) { console.error('测试 Session 清理失败', cleanupError); }
    throw error;
  }
}

async function openLive(state, readOnly, timeoutMs = 5000) {
  const {runtime} = state;
  try {
    const options = {mode: readOnly ? 1 : 2, timeoutMs, maxRows: null, maxResultBytes: null,
      maxValueBytes: null, maxSqlBytes: null, maxBindBytes: null, maxParameters: null};
    state.session = await generatedOperation(runtime, 'ofsn_database_session_open', [state.context,
      encoder.encode('matrix'), state.encode({type: 'optional', item: {type: 'OpenOptions'}}, options)], true);
    if (!state.session) throw new Error('生成 database open 未返回 Session');
    return state;
  } catch (error) {
    if (error.code !== -8) {
      try { await closeLive(state); } catch (cleanupError) { console.error('测试 Session 清理失败', cleanupError); }
    }
    throw error;
  }
}

async function liveAction(state, data) {
  if (!state) throw new Error('测试 Session 尚未打开');
  const value = (tag, payload) => ({tag, boolValue: null, int64Value: null, float64Value: null,
    textValue: null, bytesValue: null, decimalValue: null, ...payload});
  const id = () => {
    if (!Number.isSafeInteger(data.id) || data.id < 0) throw new Error('合成数据库 id 无效');
    return {name: 'id', value: value(3, {int64Value: BigInt(data.id)})};
  };
  const encoded = (params) => state.encode({type: 'array', items: {type: 'NamedParameter'}}, params);
  const sql = (name, statement, params) => generatedOperation(state.runtime, name,
    [state.context, state.session, encoder.encode(statement), encoded(params)]);
  switch (data.action) {
    case 'live-second-open': {
      if (state.secondSession) throw new Error('第二 Session 尚未释放');
      globalThis.__ofslHoldReadMs = data.holdReadMs;
      const options = {mode:2,timeoutMs:5000,maxRows:null,maxResultBytes:null,maxValueBytes:null,maxSqlBytes:null,maxBindBytes:null,maxParameters:null};
      try {
        const session = await generatedOperation(state.runtime, 'ofsn_database_session_open', [state.context,
          encoder.encode('matrix'), state.encode({type:'optional',item:{type:'OpenOptions'}},options)], true);
        state.secondSession = session;
        return {opened:true};
      } finally { globalThis.__ofslHoldReadMs = 0; }
    }
    case 'live-queued-read-timeout': {
      const name = data.kind === 'query' ? 'ofsn_database_session_query' : 'ofsn_database_session_info';
      const args = data.kind === 'query' ? [state.context, state.session, encoder.encode('SELECT 1'), encoded([])] : [state.context, state.session];
      return state.runtime.call(async function() {
        const handle = await this.callNoHandle(name, args, {kind: 'resource'});
        const until = performance.now() + data.blockMs;
        while (performance.now() < until) { /* 保持事件循环，验证操作尚未派发。 */ }
        const poll = await this.callNoHandle(`${name}_operation_poll`, [handle], {outputs: [{name:'state',kind:'int32'}]});
        let takeStatus = 0, destroyStatus = 0;
        try { await this.callBytesVector(`${name}_operation_take_json`, handle, []); } catch (error) { takeStatus = error.code ?? -999; }
        try { await this.destroyHandle(`${name}_operation_destroy`, handle); } catch (error) { destroyStatus = error.code ?? -999; }
        if (destroyStatus !== 0) {
          await new Promise(resolve => setTimeout(resolve, 0));
          await this.destroyHandle(`${name}_operation_destroy`, handle);
        }
        return {state: poll.state, takeStatus, destroyStatus};
      });
    }
    case 'live-cancel-check': {
      const params=encoded([id(), {name:'v', value:value(5,{textValue:data.value})}]);
      return state.runtime.call(async function() {
        const handle=await this.callNoHandle('ofsn_database_session_execute', [state.context,state.session,
          encoder.encode('INSERT INTO lock_test (id,v) VALUES (:id,:v)'),params], {kind:'resource'});
        await this.callNoHandle('ofsn_database_session_execute_operation_cancel',[handle],'void');
        const first=await this.callNoHandle('ofsn_database_session_execute_operation_poll',[handle],{outputs:[{name:'state',kind:'int32'}]});
        let firstDestroy=0;
        try { await this.destroyHandle('ofsn_database_session_execute_operation_destroy',handle); }
        catch(error) { firstDestroy=error.code??-999; }
        if(firstDestroy!==0) {
          const deadline=performance.now()+5000;
          for (;;) {
            await new Promise(resolve=>setTimeout(resolve,0));
            try { await this.destroyHandle('ofsn_database_session_execute_operation_destroy',handle); break; }
            catch(error) { if(error.code!==-7 || performance.now()>=deadline) throw error; }
          }
        }
        return {state:first.state,firstDestroy};
      });
    }
    case 'live-context-check': {
      const params=encoded([id(), {name:'v', value:value(5,{textValue:data.value})}]);
      return state.runtime.call(async function() {
        const handle=await this.callNoHandle('ofsn_database_session_execute', [state.context,state.session,
          encoder.encode('INSERT INTO lock_test (id,v) VALUES (:id,:v)'),params], {kind:'resource'});
        await state.context.destroy();
        let poll=await this.callNoHandle('ofsn_database_session_execute_operation_poll',[handle],{outputs:[{name:'state',kind:'int32'}]});
        while(poll.state===0){await new Promise(resolve=>setTimeout(resolve,0));poll=await this.callNoHandle('ofsn_database_session_execute_operation_poll',[handle],{outputs:[{name:'state',kind:'int32'}]});}
        let errorCode=0;
        try { await this.callBytesVector('ofsn_database_session_execute_operation_take_json',handle,[]); }
        catch(error){errorCode=error.code??-999;}
        await this.destroyHandle('ofsn_database_session_execute_operation_destroy',handle);
        return {terminalState:poll.state,errorCode};
      });
    }
    case 'live-drain-check': return {pending: !!globalThis.__ofslG0Scheduled, cleanupStatus: state.bridge.cleanupStatus(), ownedAt: globalThis.__ofslG0OwnedAt ?? null};
    case 'live-info': return generatedOperation(state.runtime, 'ofsn_database_session_info', [state.context, state.session]);
    case 'live-session-dispose-probe': {
      if (data.target !== undefined && data.target !== 'second') throw new Error('未知 Session 目标');
      const slot = data.target === 'second' ? 'secondSession' : 'session';
      if (!state[slot]) throw new Error('目标 Session 不存在');
      let status = 0;
      try { await state.runtime.destroyHandle('ofsn_database_session_destroy', state[slot]); state[slot] = null; }
      catch (error) { status = error.code ?? -999; }
      return {status, sessionPresent: !!state.session};
    }
    case 'live-pin-check': {
      const params=encoded([id(), {name:'v', value:value(5,{textValue:data.value})}]);
      return state.runtime.call(async function(){
        const handle=await this.callNoHandle('ofsn_database_session_execute',[state.context,state.session,encoder.encode('INSERT INTO lock_test (id,v) VALUES (:id,:v)'),params],{kind:'resource'});
        let destroyStatus=0;
        try {await this.destroyHandle('ofsn_database_session_destroy',state.session);state.session=null;} catch(error) {destroyStatus=error.code ?? -999;}
        let poll=await this.callNoHandle('ofsn_database_session_execute_operation_poll',[handle],{outputs:[{name:'state',kind:'int32'}]});
        const firstState=poll.state;
        while(poll.state===0){await new Promise(resolve=>setTimeout(resolve,0));poll=await this.callNoHandle('ofsn_database_session_execute_operation_poll',[handle],{outputs:[{name:'state',kind:'int32'}]});}
        let output=null,errorCode=null;
        try {output=JSON.parse(decoder.decode(await this.callBytesVector('ofsn_database_session_execute_operation_take_json',handle,[])));} catch(error){errorCode=error.code??-999;}
        await this.destroyHandle('ofsn_database_session_execute_operation_destroy',handle);
        return {destroyStatus,firstState,terminalState:poll.state,output,errorCode};
      });
    }
    case 'live-start-pending': {
      globalThis.__captureDispatch=true;globalThis.__terminalPollTrace=null;globalThis.__ofslConfirmationTiming=null;globalThis.__ofslDispatchCount=0;globalThis.__ofslG0AckHoldMs=data.holdAfterAckMs??0;globalThis.__ofslG0AckAt=null;globalThis.__ofslG0SyncHoldMs=data.holdSyncMs??0;globalThis.__ofslMainWrites=0;let dispatchReported=false;
      const params=encoded([id(), {name:'v', value:value(5,{textValue:data.value})}]);
      return state.runtime.call(async function(){
        const handle=await this.callNoHandle('ofsn_database_session_execute', [state.context,state.session,encoder.encode('INSERT INTO lock_test (id,v) VALUES (:id,:v)'),params], {kind:'resource'});
        try {let polled=await this.callNoHandle('ofsn_database_session_execute_operation_poll',[handle],{outputs:[{name:'state',kind:'int32'}]});self.postMessage({phase:'canonical-start',state:polled.state});while(polled.state===0){await new Promise(resolve=>setTimeout(resolve,0));polled=await this.callNoHandle('ofsn_database_session_execute_operation_poll',[handle],{outputs:[{name:'state',kind:'int32'}]});if(globalThis.__ofslDispatchCount&&!dispatchReported){self.postMessage({phase:'canonical-dispatched',state:polled.state});dispatchReported=true;if(data.probeAuthority){const grantBefore=state.authority.grant.slice();let contextStatus=0,revokeStatus=0;try{await state.context.destroy();}catch(error){contextStatus=error.code??-999;}try{await this.callNoHandle('ofsn_grant_revoke_v1',[state.authority.authority,state.authority.grant,state.authority.generation],{outputs:[{name:'generation',kind:'uint64'}]});}catch(error){revokeStatus=error.code??-999;}self.postMessage({phase:'authority-result',contextStatus,revokeStatus,grantUnchanged:grantBefore.every((value,index)=>value===state.authority.grant[index])});}if(data.probeCancel){let status=0;try{await this.callNoHandle('ofsn_database_session_execute_operation_cancel',[handle],'void');}catch(error){status=error.code??-999;}self.postMessage({phase:'cancel-result',status});}if(data.probeDispose){self.postMessage({phase:'dispose-attempt'});try{await this.destroyHandle('ofsn_database_session_destroy',state.session);state.session=null;self.postMessage({phase:'dispose-result',status:0});}catch(error){self.postMessage({phase:'dispose-result',status:error.code??-999});}}}}const bytes=await this.callBytesVector('ofsn_database_session_execute_operation_take_json',handle,[]);const result=JSON.parse(decoder.decode(bytes));if(data.observeLate){self.postMessage({phase:'terminal-before-drain',at:performance.timeOrigin+performance.now(),pollTrace:globalThis.__terminalPollTrace,state:polled.state,result});while(globalThis.__ofslG0Scheduled)await new Promise(resolve=>setTimeout(resolve,10));const late=await this.callNoHandle('ofsn_database_session_execute_operation_poll',[handle],{outputs:[{name:'state',kind:'int32'}]});let lateTakeStatus=0;try{await this.callBytesVector('ofsn_database_session_execute_operation_take_json',handle,[]);}catch(error){lateTakeStatus=error.code??-999;}self.postMessage({phase:'terminal-after-drain',at:performance.timeOrigin+performance.now(),state:late.state,lateTakeStatus});}return {state:polled.state,result,ackAt:globalThis.__ofslG0AckAt,pollTrace:globalThis.__terminalPollTrace,confirmation:globalThis.__ofslConfirmationTiming};}
        finally {globalThis.__captureDispatch=false;await this.destroyHandle('ofsn_database_session_execute_operation_destroy',handle);}
      });
    }
    case 'live-schema': return sql('ofsn_schema_execute',
      'CREATE TABLE IF NOT EXISTS lock_test (id INTEGER PRIMARY KEY, v TEXT NOT NULL)', []);
    case 'live-write': {
      if (typeof data.value !== 'string' || data.value.length > 131072) throw new Error('合成数据库值无效');
      return sql('ofsn_database_session_execute', 'INSERT INTO lock_test (id,v) VALUES (:id,:v)',
        [id(), {name: 'v', value: value(5, {textValue: data.value})}]);
    }
    case 'live-query': return sql('ofsn_database_session_query', 'SELECT v FROM lock_test WHERE id = :id', [id()]);
    case 'live-begin': return generatedOperation(state.runtime, 'ofsn_database_session_begin', [state.context, state.session]);
    case 'live-rollback': return generatedOperation(state.runtime, 'ofsn_database_session_rollback', [state.context, state.session]);
    case 'live-reset-diagnostics': state.opfs.resetDiagnostics(); return {reset: true};
    case 'live-diagnostics': return state.opfs.diagnostics();
    case 'live-close': await closeLive(state); return {closed: true};
    default: throw new Error('未知数据库验证操作');
  }
}

let live = null;
const receiptActions = new Set(['live-open', 'live-schema', 'live-write', 'live-query', 'live-begin', 'live-rollback',
  'live-start-pending', 'live-pin-check', 'live-cancel-check', 'live-context-check', 'live-info', 'live-queued-read-timeout']);
self.onmessage = async ({data}) => {
  let bridge = live?.bridge;
  let diagnosticOpfs = live?.opfs;
  let receiptMarked = false, receiptAt = null, environment;
  try {
    if (bridge && receiptActions.has(data.action)) {
      receiptAt = performance.timeOrigin + bridge.markReceipt();
      receiptMarked = true;
    }
    environment = {secureContext: isSecureContext, crossOriginIsolated,
      sharedArrayBuffer: typeof SharedArrayBuffer === 'function',
      opfsAvailable: typeof navigator.storage?.getDirectory === 'function'};
    if (data.action === 'storage-lock') {
      const name = data.path?.slice(1);
      if (!name || name.includes('/')) throw new Error('锁验证文件名无效');
      const root = await navigator.storage.getDirectory();
      const file = await root.getFileHandle(name);
      try {
        const handle = await file.createSyncAccessHandle();
        await handle.close();
        self.postMessage({ok: true, acquired: true});
      } catch (error) {
        self.postMessage({ok: true, acquired: false, error: {name: error?.name, message: error?.message}});
      }
      return;
    }
    if (data.action === 'live-open') {
      if (!live) throw new Error('测试 Session 尚未初始化');
      if (live.session) throw new Error('测试 Worker 已有 Session');
      if (globalThis.__ofslG0Scheduled || bridge.cleanupStatus()) throw Object.assign(new Error('数据库操作尚未排空'), {code:-7});
      globalThis.__ofslG0HoldOwnedMs = data.holdOwnedMs ?? 0;
      globalThis.__ofslG0FailCleanup = !!data.failCleanup;
      try { live = await openLive(live, !!data.readOnly, data.timeoutMs ?? 5000); }
      catch (error) { if (error.code !== -8) live = null; throw error; }
      self.postMessage({ok: true, environment, ready: bridge.isReady(), result: {opened: true},
        ...(data.captureTiming ? {timing: {receiptAt, preparedAt: performance.timeOrigin + performance.now()}} : {})});
      return;
    }
    if (data.action.startsWith('live-') && data.action !== 'live-init') {
      if (globalThis.__ofslG0Scheduled && !['live-session-dispose-probe', 'live-drain-check'].includes(data.action)) throw Object.assign(new Error('数据库操作尚未排空'), {code:-7});
      const result = await liveAction(live, data);
      if (data.action === 'live-close') live = null;
      const reply = {ok: true, environment, ready: bridge?.isReady() ?? false, result,
        ...(data.captureTiming ? {timing: {receiptAt, preparedAt: performance.timeOrigin + performance.now()}} : {})};
      const send = () => { if (reply.timing) reply.timing.sentAt = performance.timeOrigin + performance.now(); self.postMessage(reply); };
      if (data.delayExecutorReply) setTimeout(send, 800); else send();
      return;
    }
    if (live) throw new Error('测试 Worker 已有 Session');
    const facadeSupport = data.action === 'facade-write' || data.action === 'facade-read'
      ? await import('/generatedFacadeWorkerSupport.mjs') : null;
    const facadeWasm = facadeSupport ? await facadeSupport.readGeneratedFacadeWasm() : null;
    const moduleOptions = {ofslDatabaseValidationBridge(value) { bridge = value; }};
    if (facadeWasm) moduleOptions.wasmBinary = facadeWasm.bytes;
    const module = await createDatabase(moduleOptions);
    const originalPoll = module._ofsn_database_session_execute_operation_poll;
    module._ofsn_database_session_execute_operation_poll = (...args) => {
      const before = performance.timeOrigin + performance.now();
      const result = originalPoll(...args);
      const after = performance.timeOrigin + performance.now();
      if (globalThis.__captureDispatch && !globalThis.__terminalPollTrace && result === 0 &&
          new DataView(module.HEAPU8.buffer).getInt32(args[1], true) !== 0) globalThis.__terminalPollTrace = {before, after};
      return result;
    };
    globalThis.__ofslAsyncify = module.Asyncify;
    if (!bridge) throw new Error('同实例 SQLite 私有桥未初始化');
    // 从宿主对象移除一次性接收器；验证桥仍只存在当前 Worker 闭包。
    delete module.ofslDatabaseValidationBridge;
    const opfs = await installPrivateOpfs(bridge, {
      whwasmutilUrl: new URL('/vendor/whwasmutil.js', location.href).href,
      jaccwabytUrl: new URL('/vendor/jaccwabyt.js', location.href).href,
      helperUrl: new URL('/vendor/sqlite3-vfs-helper.mjs', location.href).href,
      opfsUrl: new URL('/vendor/sqlite3-vfs-opfs.mjs', location.href).href,
      proxyDirectoryUrl: new URL('/vendor/', location.href).href,
    });
    diagnosticOpfs = opfs;
    let result;
    if (data.action === 'live-init') {
      live = await initializeLive(module, opfs, bridge, data.path);
      result = {initialized: true};
    } else if (facadeSupport) {
      result = await facadeSupport.runGeneratedFacade(module, opfs, data.path,
        data.action === 'facade-read', facadeWasm.sha256);
    } else {
      result = data.action.startsWith('core-')
        ? await runGeneratedCore(module, opfs, data.path, data.action === 'core-read')
        : opfs.probe(data.path, data.action === 'read');
    }
    self.postMessage({ok: true, environment, ready: bridge.isReady(), sqliteSourceId: opfs.sqliteSourceId, result});
  } catch (error) {
    const opfsDiagnostics = error?.opfsDiagnostics ?? diagnosticOpfs?.diagnostics();
    self.postMessage({ok: false, environment, ready: bridge?.isReady() ?? false,
      ...(data.captureTiming ? {timing: {receiptAt, preparedAt: performance.timeOrigin + performance.now()}} : {}),
      ...(opfsDiagnostics ? {opfsDiagnostics} : {}),
      error: {name: error?.name ?? 'Error', message: error?.message ?? String(error), code: error?.code ?? null}});
  } finally {
    if (receiptMarked) bridge.clearReceipt();
  }
};
