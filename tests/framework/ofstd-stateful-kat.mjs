// OFSTD stateful KAT 统一描述资源生命周期与失败边界，避免重复测试编排。

export function scenarioMethodName(scenario, fallback) {
  const names = {
    deterministicRandomKat: '__ofslDeterministicRandomKat',
    atomicKat: '__ofslAtomicKat',
    synchronizationKat: '__ofslSynchronizationKat',
  };
  return names[scenario] ?? fallback;
}

export async function runAtomicKat(sdk) {
  const value = await sdk.valueCreate(5, 1n);
  try {
    const previous = await sdk.valueFetchCalculate(value, 1, 2n, 5);
    const exchanged = await sdk.valueCompareExchange(value, 3n, 5n, 5, 5);
    const loaded = await sdk.valueLoad(value, 5);
    return { previous, observed: exchanged.observed, exchanged: exchanged.exchanged, value: loaded };
  } finally {
    await sdk.valueDestroy(value);
  }
}

export async function runSynchronizationKat(sdk) {
  const queue = await sdk.boundedQueueCreate(15, 2n, 32n);
  try {
    await sdk.boundedQueuePut(queue, 42n, Uint8Array.of(1, 2, 3), 0n, 0);
    const result = await sdk.boundedQueueTake(queue, 0n, 0);
    await sdk.boundedQueueClose(queue);
    return { scalar: result.scalarPayload, bytes: result.bytesPayload, present: result.present };
  } finally {
    await sdk.boundedQueueDestroy(queue);
  }
}
