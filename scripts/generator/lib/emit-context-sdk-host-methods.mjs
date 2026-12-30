// 宿主 SDK 方法只负责 active Node carrier 编排与结果解码，不承载 Core 业务语义。
export function buildNodeTsMethodBody({ callExpression, cAbi, encodedPrefix, returnType, awaitCall, canonicalJsonProfile = 'v1' }) {
  if (cAbi.returns.abiKind === 'resource') {
    const awaitPrefix = awaitCall ? 'await ' : '';
    const resourceName = cAbi.returns.resourceName ?? returnType;
    if (cAbi.returns.isOptionalReturn) {
      return `${encodedPrefix}    const rawResource = ${awaitPrefix}${callExpression};
    if (rawResource === null) return null;
    return ${resourceName}.createFromOwner(OFSL_RESOURCE_FACTORY, rawResource, this, this.ownerToken);`;
    }
    return `${encodedPrefix}    return ${resourceName}.createFromOwner(OFSL_RESOURCE_FACTORY, ${awaitPrefix}${callExpression}, this, this.ownerToken);`;
  }
  if (cAbi.resourceLifecycle === 'destroy') {
    const resourceName = cAbi.params.find((param) => param.abiKind === 'resource')?.name ?? 'handle';
    const awaitPrefix = awaitCall ? 'await ' : '';
    return `${encodedPrefix}    ${awaitPrefix}${callExpression};
    ${resourceName}.markDestroyed();`;
  }
  if (cAbi.returns.abiKind !== 'utf8_json') {
    return `${encodedPrefix}    return ${callExpression};`;
  }
  return buildCanonicalJsonDecodeBody({
    callExpression,
    cAbi,
    encodedPrefix,
    returnType,
    awaitCall,
    optional: cAbi.returns.isOptionalReturn,
    canonicalJsonProfile,
  });
}

export function buildCanonicalJsonDecodeBody({ callExpression, cAbi, encodedPrefix, returnType, awaitCall, optional, jsonInputExpression = 'JSON.stringify(raw)', canonicalJsonProfile = 'v1' }) {
  const cast = returnType === 'unknown' ? '' : ` as ${returnType}`;
  const awaitPrefix = awaitCall ? 'await ' : '';
  const logicalTypeLiteral = JSON.stringify(cAbi.returns.logicalType);
  if (optional) {
    return `${encodedPrefix}    const raw = ${awaitPrefix}${callExpression};
    return raw === null ? null : decodeOfslCanonicalJson(${logicalTypeLiteral}, ${jsonInputExpression}, { types: OFSL_CANONICAL_JSON_TYPES, profile: '${canonicalJsonProfile}' })${cast};`;
  }
  return `${encodedPrefix}    const raw = ${awaitPrefix}${callExpression};
    return decodeOfslCanonicalJson(${logicalTypeLiteral}, ${jsonInputExpression}, { types: OFSL_CANONICAL_JSON_TYPES, profile: '${canonicalJsonProfile}' })${cast};`;
}
