// 直接生成最小合法 WASM 字节，避免测试依赖外部编译工具链。
function encodeUnsigned(value) {
  const bytes = [];
  let remaining = value;
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining !== 0) byte |= 0x80;
    bytes.push(byte);
  } while (remaining !== 0);
  return bytes;
}

function encodeSection(id, content) {
  return [id, ...encodeUnsigned(content.length), ...content];
}

function encodeName(name) {
  const bytes = [...Buffer.from(name, 'utf8')];
  return [...encodeUnsigned(bytes.length), ...bytes];
}

export function createWasmFunctionExports(names) {
  const typeSection = [1, 0x60, 0, 0];
  const functionSection = [names.length, ...names.map(() => 0)];
  const exportSection = [names.length];
  names.forEach((name, index) => {
    exportSection.push(...encodeName(name), 0, ...encodeUnsigned(index));
  });
  const codeSection = [names.length];
  names.forEach(() => codeSection.push(2, 0, 0x0b));
  return Uint8Array.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...encodeSection(1, typeSection),
    ...encodeSection(3, functionSection),
    ...encodeSection(7, exportSection),
    ...encodeSection(10, codeSection),
  ]);
}
