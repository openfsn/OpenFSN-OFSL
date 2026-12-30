// stress lane 的固定预算、宿主 artifact 描述与确定性 seed owner。
export const STRESS_CONFIG = Object.freeze({
  version: 'ofstd-stress-v1',
  seed: 31031,
  workerCount: 4,
  operationBudget: 64,
  durationBudgetMs: 6_000,
  callTimeoutMs: 2_000,
  timeoutCleanupGraceMs: 250,
  progressGapBudgetMs: 2_000,
  laneTimeoutMs: 15_000,
  globalDeadlineMs: 90_000,
  nativeRepetitions: 4,
  resourceLimits: Object.freeze({
    bufferMaxSize: 16,
    collectionMaxEntries: 2,
    collectionMaxPayloadBytes: 16,
    queueCapacity: 2,
    maxPayloadBytes: 32,
    executorCapacity: 2,
    channelCapacity: 1,
  }),
});

export const WASM_SDKS = Object.freeze([
  {
    id: 'memory_buffer',
    source: 'dist/ts/memory_buffer/MemoryBuffer.js',
    wasm: 'dist/wasm/memory_buffer/memory_buffer.js',
    exportName: 'MemoryBuffer',
  },
  {
    id: 'collections',
    source: 'dist/ts/collections/Collections.js',
    wasm: 'dist/wasm/collections/collections.js',
    exportName: 'Collections',
  },
  {
    id: 'synchronization',
    source: 'dist/ts/synchronization/Synchronization.js',
    wasm: 'dist/wasm/synchronization/synchronization.js',
    exportName: 'Synchronization',
  },
  {
    id: 'execution',
    source: 'dist/ts/execution/Execution.js',
    wasm: 'dist/wasm/execution/execution.js',
    exportName: 'Execution',
  },
]);

export const FOUNDATION_WASM = Object.freeze({
  source: 'dist/ts/foundation/Foundation.js',
  wasm: 'dist/wasm/foundation/foundation.js',
  directory: 'dist/wasm/foundation',
});

export function createRng(seed) {
  let value = seed >>> 0;
  return () => {
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    return value >>> 0;
  };
}

export function workerSeed(worker) {
  return (STRESS_CONFIG.seed + ((worker + 1) * 0x9e3779b9)) >>> 0;
}
