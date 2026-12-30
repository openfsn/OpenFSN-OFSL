// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
// 真实页面夹具仅调用正式WASM公开C ABI，不提供另一授权或文件实现。
export function createHostFixture(wasm) {
  const allocations = [];
  const encode = new TextEncoder();
  const decode = new TextDecoder();
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const equal = (actual, expected, message) => check(actual === expected, `${message}：${actual} != ${expected}`);
  function allocate(value) {
    const bytes = typeof value === 'number' ? new Uint8Array(value)
      : typeof value === 'string' ? encode.encode(value) : value;
    const pointer = wasm._ofsn_alloc(BigInt(bytes.length || 1));
    check(pointer !== 0, '公开ofsn_alloc分配成功');
    allocations.push(pointer); wasm.HEAPU8.set(bytes, pointer);
    return { pointer, length: bytes.length };
  }
  const u64 = (pointer) => new DataView(wasm.HEAPU8.buffer).getBigUint64(pointer, true);
  const u32 = (pointer) => new DataView(wasm.HEAPU8.buffer).getUint32(pointer, true);
  const call = (name, ...args) => { check(typeof wasm[`_${name}`] === 'function', `存在公开ABI ${name}`); return wasm[`_${name}`](...args); };
  const text = (value) => allocate(JSON.stringify(value));
  function query(authority) {
    const output = allocate(4096), length = allocate(8);
    const status = call('ofsn_policy_query_v1', authority.pointer, 32n, output.pointer, 4096n, length.pointer);
    return { status, value: status === 0 ? JSON.parse(decode.decode(wasm.HEAPU8.subarray(output.pointer, output.pointer + Number(u64(length.pointer))))) : null };
  }
  function create() {
    const config = text({ schemaVersion: '1', targetId: 'browser-host-test', limits: {}, providerId: 'browser-volatile-fs-v1',
      roots: [{ rootId: 'root', resourceDomain: 'filesystem', uriRoot: 'datafile://root' }], initialization: { mode: 'new_volatile_epoch' } });
    const authority = allocate(32), length = allocate(8);
    const status = call('ofsn_trusted_application_authority_create_v1', config.pointer, BigInt(config.length), authority.pointer, 32n, length.pointer);
    if (status !== 0) return { status, authority };
    const current = query(authority); equal(current.status, 0, '正式空策略query');
    equal(current.value.revision, '1', '新epoch必须空策略revision1');
    return { status, authority, state: current.value };
  }
  const shutdown = (fixture) => call('ofsn_host_authority_shutdown_v1', fixture.authority.pointer, 32n);
  function authorize(fixture, compatibilityId) {
    const now = Date.now();
    const actions = ['filesystem.close', 'filesystem.read', 'filesystem.stat', 'filesystem.write'];
    const principal = { issuer: 'issuer', audience: 'audience', applicationId: 'app', subjectId: 'subject', tenantId: null };
    const groupId = '33333333-3333-3333-3333-333333333333';
    const snapshot = { schemaVersion: '1', targetId: 'browser-host-test', policyEpoch: fixture.state.policyEpoch, revision: '2',
      catalog: { schemaVersion: '1', compatibilityId }, groups: [{ id: groupId, revision: '1', displayName: '页面测试', description: '', actions }],
      bindings: [{ id: '44444444-4444-4444-4444-444444444444', revision: '1', principal: { ...principal, session: { mode: 'exact', sessionId: 'session' } },
        groupId, resource: { kind: 'filesystem', resourceDomain: 'filesystem', rootId: 'root', uri: 'datafile://root', scopeKind: 'subtree' },
        effect: 'allow', validUntilMs: String(now + 300000) }], retiredIds: { groups: [], bindings: [] } };
    const publication = text({ schemaVersion: '1', targetId: 'browser-host-test', policyEpoch: fixture.state.policyEpoch,
      managerEpoch: fixture.state.managerEpoch, candidateId: '66666666-6666-6666-6666-666666666666', operationId: `${fixture.state.managerEpoch}:1`,
      operationSequence: '1', expectedRevision: '1', snapshot });
    const output = allocate(4096), length = allocate(8);
    equal(call('ofsn_policy_publish_v1', fixture.authority.pointer, 32n, publication.pointer, BigInt(publication.length), output.pointer, 4096n, length.pointer), 0, '显式发布allow');
    const identity = text({ schemaVersion: '1', principal: { ...principal, sessionId: 'session', authenticatedAtMs: String(now - 100), validUntilMs: String(now + 300000) },
      resourceDomain: 'filesystem', maximumContexts: '8' });
    fixture.owner = allocate(32);
    equal(call('ofsn_resource_owner_create_managed_v1', fixture.authority.pointer, 32n, identity.pointer, BigInt(identity.length), fixture.owner.pointer, 32n, length.pointer), 0, '正式owner创建');
    fixture.grant = allocate(32); const generation = allocate(8), uri = allocate('datafile://root'), scopes = text(actions);
    equal(call('ofsn_grant_issue_v1', fixture.authority.pointer, 32n, fixture.owner.pointer, 32n, uri.pointer, BigInt(uri.length), 2,
      scopes.pointer, BigInt(scopes.length), BigInt(now + 60000), fixture.grant.pointer, 32n, length.pointer, generation.pointer), 0, '正式grant签发');
    fixture.generation = u64(generation.pointer); fixture.contextOutput = allocate(4);
    equal(call('ofsn_verified_context_bind_v1', fixture.authority.pointer, 32n, fixture.owner.pointer, 32n,
      fixture.grant.pointer, 32n, fixture.generation, fixture.contextOutput.pointer), 0, '正式Context绑定');
    fixture.context = u32(fixture.contextOutput.pointer);
  }
  function seven(fixture) {
    const request = text({ uri: 'datafile://root/new-file.bin' });
    const base = [fixture.context, fixture.owner.pointer, 32n, request.pointer, BigInt(request.length)];
    const count = allocate(8), output = allocate(32), exists = allocate(4);
    equal(call('ofsn_file_sync_exists', ...base, exists.pointer), 0, '未预开URI exists'); equal(u32(exists.pointer), 0, '初次missing');
    const data = allocate('abcdef');
    equal(call('ofsn_file_sync_write', ...base, data.pointer, 6n, count.pointer), 0, '真实MEMFS整文件写'); equal(u64(count.pointer), 6n, '整文件写count');
    equal(call('ofsn_file_sync_read', ...base, output.pointer, 32n, count.pointer), 0, '真实MEMFS整文件读');
    equal(decode.decode(wasm.HEAPU8.subarray(output.pointer, output.pointer + Number(u64(count.pointer)))), 'abcdef', '真实MEMFS内容');
    equal(call('ofsn_file_sync_exists', ...base, exists.pointer), 0, '创建后exists'); equal(u32(exists.pointer), 1, '已创建存在');
    const open = text({ mode: 'w', uri: 'datafile://root/new-file.bin' });
    fixture.companion = allocate(32); const handle = allocate(4);
    equal(call('ofsn_file_sync_open', fixture.context, fixture.owner.pointer, 32n, open.pointer, BigInt(open.length),
      fixture.companion.pointer, 32n, count.pointer, handle.pointer), 0, '正式open返回companion');
    fixture.handle = u32(handle.pointer); const position = text(null), zero = text('0');
    const resource = [fixture.context, fixture.owner.pointer, 32n, fixture.handle, fixture.companion.pointer, 32n];
    equal(call('ofsn_file_handle_write', ...resource, data.pointer, 6n, 0n, 6n, 6n, zero.pointer, BigInt(zero.length), count.pointer), 0, 'w打开后填充真实文件');
    equal(call('ofsn_file_handle_read', ...resource, 0n, 2n, 2n, position.pointer, BigInt(position.length), output.pointer, 32n, count.pointer), 0, '真实handle cursor read');
    equal(u64(count.pointer), 2n, 'handle read count'); equal(decode.decode(wasm.HEAPU8.subarray(output.pointer, output.pointer + 2)), 'ab', 'cursor read内容');
    const replace = allocate('XY');
    equal(call('ofsn_file_handle_write', ...resource, replace.pointer, 2n, 0n, 2n, 2n, zero.pointer, BigInt(zero.length), count.pointer), 0, '真实handle绝对write');
    equal(u64(count.pointer), 2n, 'handle write count');
    equal(call('ofsn_file_handle_read', ...resource, 0n, 2n, 2n, position.pointer, BigInt(position.length), output.pointer, 32n, count.pointer), 0, '绝对write不改变cursor');
    equal(decode.decode(wasm.HEAPU8.subarray(output.pointer, output.pointer + 2)), 'cd', 'cursor保持');
    equal(call('ofsn_file_handle_close', ...resource), 0, '真实handle鉴权close');
    equal(call('ofsn_file_sync_read', ...base, output.pointer, 32n, count.pointer), 0, '写后readback');
    equal(decode.decode(wasm.HEAPU8.subarray(output.pointer, output.pointer + Number(u64(count.pointer)))), 'XYcdef', '写后真实内容');
    return { content: 'XYcdef', APIs: 7 };
  }
  function stale(fixture) {
    const pointer = allocate(4), generation = allocate(8), request = text({ mode: 'w', uri: 'datafile://root/new-file.bin' });
    equal(call('ofsn_verified_context_bind_v1', fixture.authority.pointer, 32n, fixture.owner.pointer, 32n,
      fixture.grant.pointer, 32n, fixture.generation, pointer.pointer), -9, '挂起后旧grant/owner拒绝');
    equal(call('ofsn_file_sync_write', fixture.context, fixture.owner.pointer, 32n, request.pointer, BigInt(request.length), 0, 0n, generation.pointer), -9, '挂起后旧Context写拒绝');
    equal(query(fixture.authority).value.authorityState, 'closing', '挂起进入终态closing');
  }
  function free() { while (allocations.length) wasm._ofsn_free(allocations.pop()); }
  return { wasm, create, query, authorize, seven, stale, shutdown, equal, free, allocate, call };
}
