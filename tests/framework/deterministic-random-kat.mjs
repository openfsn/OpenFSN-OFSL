// 确定性随机 KAT 复用同一 SDK 场景，验证跨宿主输出一致性。

export async function runDeterministicRandomKat(sdk) {
  const engine = await sdk.engineCreate(1, 5489n);
  try {
    const bytes = await sdk.engineFillBytes(engine, 10n);
    const next = await sdk.engineNextUint64(engine);
    return { bytes, next };
  } finally {
    await sdk.engineDestroy(engine);
  }
}
