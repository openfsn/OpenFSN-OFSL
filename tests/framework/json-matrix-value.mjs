// expect.json 使用规范 JSON 整数载体；显式 typed 叶子与不透明资源保留原类型。
export function normalizeJsonMatrixValue(value, expected, isResource = false) {
  if (isResource || isTypedExpectation(expected) || expected?.$type === 'object') return value;
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) {
    return value.map((item, index) => normalizeJsonMatrixValue(item, expected?.[index]));
  }
  if (value && typeof value === 'object'
      && !(value instanceof ArrayBuffer) && !ArrayBuffer.isView(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, normalizeJsonMatrixValue(item, expected?.[key])]),
    );
  }
  return value;
}

function isTypedExpectation(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && ['$ofslU64', '$ofslI64', '$ofslBytesHex'].some((key) => Object.hasOwn(value, key));
}
