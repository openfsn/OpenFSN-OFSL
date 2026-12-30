import assert from 'node:assert/strict';

// WHY：同一公开方法名可对应不同闭合 verb，必须以冻结的 C symbol 选定唯一 pending body。
export function extractCppFunction(source, cSymbol) {
  return extractBracedDeclaration(source, `ofsn_status_t ${cSymbol}(`, `C ABI glue: ${cSymbol}`);
}

export function extractCppOwnerMethod(source, owner, cSymbol) {
  const method = owner.functions.find((candidate) => candidate.cSymbol === cSymbol);
  assert.ok(method, `missing ${cSymbol} projection on ${owner.owner}`);
  const anchor = `${owner.className}::${method.method}(${method.sdkSignatureModel.cppParamList})`;
  return extractBracedDeclaration(source, anchor, `${owner.className} C++ ${cSymbol}`);
}

export function extractTsOwnerMethod(source, owner, cSymbol) {
  const method = owner.functions.find((candidate) => candidate.cSymbol === cSymbol);
  assert.ok(method, `missing ${cSymbol} TypeScript projection on ${owner.owner}`);
  const signature = method.sdkSignatureModel;
  const anchor = signature.isDestroy
    ? 'async dispose(): Promise<void>'
    : `${signature.isStatic ? 'static ' : ''}async ${method.method}(${signature.tsParamList}): Promise<${signature.tsReturnType}>`;
  return extractBracedDeclaration(source, anchor, `${owner.className} TypeScript ${cSymbol}`);
}

export function extractBracedDeclaration(source, anchor, label) {
  const start = source.indexOf(anchor);
  assert.notEqual(start, -1, `missing ${label}`);
  const bodyStart = source.indexOf('{', start);
  assert.notEqual(bodyStart, -1, `missing ${label} body`);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}' && --depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`unterminated ${label}`);
}
