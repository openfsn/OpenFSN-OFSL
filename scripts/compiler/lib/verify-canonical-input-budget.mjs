// 闭合 JSON 入参必须在可执行的普通 async 边界声明有界预算。
export function verifyCanonicalInputBudget(ir, catalog, failures, typeProfile) {
  for (const [serviceName, service] of Object.entries(ir?.services ?? {})) {
    for (const [name, fn] of Object.entries(service?.functions ?? {})) {
      const attributes = fn?.attributes ?? {};
      const hasBudget = Object.hasOwn(attributes, 'canonical_input_max_bytes');
      const closed = (fn.params ?? []).some((param) => param.direction !== 'out' && containsClosedStruct(param.type, catalog));
      if (closed || hasBudget) {
        const path = `services.${serviceName}.functions.${name}.attributes.canonical_input_max_bytes`;
        const budget = attributes.canonical_input_max_bytes;
        if (typeProfile.irVersion !== '2.1' || !closed || attributes.async !== true || attributes.deferred === true
            || typeof fn.generatedCoreAnchor !== 'string'
            || typeof fn.asyncPublicMethod === 'string'
            || !Number.isSafeInteger(budget) || budget <= 0) {
          failures.push(`[VIR-023] ${path} requires a safe positive integer and a closed input on a supported ordinary v2.1 async Core anchor`);
        }
      }
      if (Object.hasOwn(attributes, 'async_payload_max_bytes')) {
        const path = `services.${serviceName}.functions.${name}.attributes.async_payload_max_bytes`;
        const payloadBudget = attributes.async_payload_max_bytes;
        if (typeProfile.irVersion !== '2.1' || attributes.async !== true || attributes.deferred === true
            || typeof fn.generatedCoreAnchor !== 'string'
            || !Number.isSafeInteger(payloadBudget) || payloadBudget <= 0) {
          failures.push(`[VIR-023] ${path} requires a safe positive integer on a supported ordinary v2.1 async Core anchor`);
        }
      }
    }
  }
}

function containsClosedStruct(typeRef, catalog, visited = new Set()) {
  if (!typeRef || typeof typeRef !== 'object') return false;
  const name = typeRef.type;
  const definition = catalog.get(name);
  if (definition && !visited.has(name)) {
    visited.add(name);
    if (definition.kind === 'struct') {
      if (definition.rejectUnknownFields === true) return true;
      if ((definition.fields ?? []).some((field) => containsClosedStruct(field.type, catalog, visited))) return true;
    }
    if (definition.kind === 'alias' && containsClosedStruct(definition.carrier ?? definition.target, catalog, visited)) return true;
    if (definition.kind === 'union' && (definition.variants ?? []).some((variant) =>
      (variant.fields ?? []).some((field) => containsClosedStruct(field.type, catalog, visited)))) return true;
  }
  return ['item', 'items', 'key', 'value'].some((key) => containsClosedStruct(typeRef[key], catalog, visited));
}
