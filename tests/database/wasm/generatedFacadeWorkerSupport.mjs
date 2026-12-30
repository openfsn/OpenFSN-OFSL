// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 仅在受控 Worker 中调用生成的 database facade，不传递 Context 或句柄。
import { configureOfslRuntime, loadOfslWasm } from '/runtime/index.js';

export async function readGeneratedFacadeWasm() {
  const response = await fetch('/database.wasm');
  if (!response.ok) throw new Error(`读取 database WASM 失败：${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return {bytes, sha256: Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')};
}

async function fileExists(path) {
  if (typeof path !== 'string' || !/^\/[^/\\\0]+$/u.test(path)) throw new Error('合成 OPFS 数据库路径无效');
  const root = await navigator.storage.getDirectory();
  try { await root.getFileHandle(path.slice(1)); return true; }
  catch (error) {
    if (error?.name === 'NotFoundError') return false;
    throw error;
  }
}

function vectorParameters(parameters) {
  return parameters.map((item) => ({...item, value: {...item.value,
    int64Value: item.value.int64Value?.$ofslI64 === undefined
      ? item.value.int64Value : BigInt(item.value.int64Value.$ofslI64)}}));
}

// 只将 bigint 转为向量的整数文本，供报告和跨 Worker 的值比较使用。
function reportValue(value) {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(reportValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, reportValue(item)]));
  }
  return value;
}

export async function runGeneratedFacade(module, opfs, path, readOnly, wasmSha256) {
  const response = await fetch('/database-smoke.json');
  if (!response.ok) throw new Error('数据库共享 smoke 向量读取失败');
  const vector = (await response.json()).find((item) => item.id === 'sqlite-file-persists-after-dispose-and-reopen');
  if (!vector) throw new Error('数据库共享 smoke 向量缺失');
  const step = (id) => {
    const found = vector.steps.find((item) => item.id === id);
    if (!found) throw new Error(`数据库 smoke 步骤缺失：${id}`);
    return found.input.args;
  };
  const {Database, DatabaseSession} = await import('/generated-facade/Database.js');
  const exportName = '_ofsn_database_session_open';
  const original = module[exportName];
  const descriptor = Reflect.getOwnPropertyDescriptor(module, exportName);
  if (typeof module.ofsn_database_session_open === 'function'
      || typeof module.exports?.ofsn_database_session_open === 'function') {
    throw new Error('Runtime 会优先调用无前缀 open 导出，无法通过当前包装观察真实调用');
  }
  if (typeof original !== 'function' || !descriptor || !('value' in descriptor) || descriptor.writable !== true) {
    throw new Error('真实 WASM 的 _ofsn_database_session_open 不存在或不是可写的数据属性，无法计数');
  }
  let calls = 0;
  const wrapped = function(...args) { calls++; return Reflect.apply(original, this, args); };
  let runtime, authority, context, session, invalidSession, failure, result;
  try {
    if (!Reflect.set(module, exportName, wrapped) || module[exportName] !== wrapped) {
      throw new Error('无法替换真实 WASM open 导出，不能证明调用次数');
    }
    configureOfslRuntime({moduleUrls: {database: new URL('/database.js', location.href).href},
      moduleFactories: {database: () => module}});
    runtime = await loadOfslWasm('database');
    const sameRuntime = await loadOfslWasm('database') === runtime && runtime.instance === module;
    if (!sameRuntime) throw new Error('生成 facade 必须共享绑定 Context 的同一个 Runtime 和 WASM 实例');
    authority = opfs.createTestAuthority(path);
    context = await runtime.bindVerifiedContext(authority.authority, authority.owner, authority.grant, authority.generation);
    const before = await fileExists(path);
    if (before !== readOnly) throw new Error(`合成 OPFS 文件初始状态错误：exists=${before} readOnly=${readOnly}`);
    const open = step(readOnly ? 'open-read' : 'open-write');
    result = {vectorId: vector.id, wasmSha256, sameRuntime, fileExistsBeforeOpen: before};

    if (!readOnly) {
      let rejected;
      try { invalidSession = await Database.open(context, open.logicalDatabaseId, {...open.options, serverRole: true}); }
      catch (error) { rejected = {isTypeError: error instanceof TypeError, name: error?.name, message: error?.message}; }
      const fileExistsAfterInvalid = await fileExists(path);
      result.invalid = {error: rejected ?? null, openCalls: calls, fileExistsAfterInvalid};
      if (!rejected?.isTypeError || rejected.name !== 'TypeError' || !/unknown field serverRole/u.test(rejected.message ?? '')) {
        throw new Error(`生成 facade 未以未知字段 TypeError 拒绝 serverRole：${JSON.stringify(result.invalid)}`);
      }
      if (calls !== 0 || fileExistsAfterInvalid) {
        throw new Error(`未知字段拒绝发生在数据库 I/O 后：${JSON.stringify(result.invalid)}`);
      }
    }

    const beforeValid = calls;
    session = await Database.open(context, open.logicalDatabaseId, open.options);
    result.validOpenCalls = calls - beforeValid;
    result.generatedSession = session instanceof DatabaseSession;
    if (result.validOpenCalls !== 1) {
      throw new Error(`正例未观察到恰好一次真实 WASM open：${result.validOpenCalls}；检查导出包装是否被绕过`);
    }
    if (!result.generatedSession) throw new Error('生成的 Database.open 未返回同一 facade 的 DatabaseSession');
    if (!readOnly) {
      const schema = step('schema');
      const write = step('write-bound-value');
      const schemaResult = await session.executeSchema(context, schema.sql, vectorParameters(schema.parameters));
      const writeResult = await session.execute(context, write.sql, vectorParameters(write.parameters));
      result.dtoTypes = {schemaAffectedRows: typeof schemaResult.affectedRows, writeAffectedRows: typeof writeResult.affectedRows};
      result.schema = reportValue(schemaResult);
      result.write = reportValue(writeResult);
    }
    const query = step(readOnly ? 'read-after-reopen' : 'read-bound-value');
    result.query = reportValue(await session.query(context, query.sql, vectorParameters(query.parameters)));
    await session.dispose();
    session = null;
    result.disposed = true;
  } catch (error) { failure = error; }
  for (const cleanup of [
    async () => { if (invalidSession) await invalidSession.dispose(); },
    async () => { if (session) await session.dispose(); },
    async () => { if (context) await context.destroy(); },
    async () => { if (authority) authority.stop(); },
    async () => { if (runtime) await runtime.teardown(); },
    async () => {
      if (!Reflect.set(module, exportName, original) || module[exportName] !== original) {
        throw new Error('无法恢复真实 WASM open 导出');
      }
      if (result) result.openExportRestored = true;
    },
  ]) {
    try { await cleanup(); }
    catch (error) {
      failure = failure
        ? new Error(`${failure.message}；清理失败：${error?.message ?? String(error)}`, {cause: failure})
        : error;
    }
  }
  if (failure) throw failure;
  return result;
}
