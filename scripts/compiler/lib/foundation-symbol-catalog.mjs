// 基础符号目录由语义解析、Verify 与 Schema 投影共享，避免冻结集合在阶段间漂移。
export const FOUNDATION_GLOBAL_SYMBOL_NAMES = Object.freeze([
  'ofsn_abi_get_capability_version',
  'ofsn_abi_get_version',
  'ofsn_alloc',
  'ofsn_free',
  'ofsn_random_bytes',
  'ofsn_status_message',
  'ofsn_status_name',
]);

export const FOUNDATION_CAPABILITIES = Object.freeze([
  Object.freeze({ available: true, id: 1, name: 'FOUNDATION' }),
  Object.freeze({ available: true, id: 2, name: 'MEMORY' }),
  Object.freeze({ available: true, id: 3, name: 'STATUS' }),
  Object.freeze({ available: true, id: 4, name: 'RANDOM' }),
  Object.freeze({ available: true, id: 5, name: 'TIME' }),
  Object.freeze({ available: true, id: 6, name: 'DETERMINISTIC_RANDOM' }),
  Object.freeze({ available: true, id: 7, name: 'ATOMIC' }),
  Object.freeze({ available: true, id: 8, name: 'SYNCHRONIZATION' }),
  Object.freeze({ available: true, id: 9, name: 'BLOCKING_WAIT' }),
  Object.freeze({ available: true, id: 10, name: 'EXECUTION' }),
  Object.freeze({ available: true, id: 11, name: 'HOST_CALLBACKS' }),
  Object.freeze({ available: true, id: 12, name: 'PARALLEL_THREADS' }),
]);

const foundationGlobalSymbolNameSet = new Set(FOUNDATION_GLOBAL_SYMBOL_NAMES);
const foundationCapabilityById = new Map(FOUNDATION_CAPABILITIES.map((capability) => [capability.id, capability]));

export function isRegisteredFoundationGlobalSymbolName(name) {
  return typeof name === 'string' && foundationGlobalSymbolNameSet.has(name);
}

export function isRegisteredFoundationCapability(capability) {
  const registered = foundationCapabilityById.get(capability?.id);
  return registered !== undefined
    && registered.name === capability?.name
    && registered.available === capability?.available;
}
