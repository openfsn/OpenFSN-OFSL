// @aiep ofsl-id-snowflake-module-intake-validation-plan#feature/generated-surfaces
// 构造共享 C++ MatrixMain 驱动模型，按 IDL 机械投影标量、字符串、字节缓冲、结构与资源分发。
export function isStructNamedTypeModel(model) {
  return model?.kind === 'struct' && Array.isArray(model.fields);
}

export function buildCppMatrixMainModel(context) {
  const functions = Array.isArray(context.functions) ? context.functions : [];
  const resourceModels = Array.isArray(context.resourceModels) ? context.resourceModels : [];
  const namedTypeModels = context.namedTypeModels ?? {};
  const methods = functions.map((fn) => {
    const cAbi = fn?.cAbi;
    const params = Array.isArray(cAbi?.params) ? cAbi.params : [];
    const inputParams = params.map((param, index) => ({
      nameLiteral: JSON.stringify(param?.name ?? ''),
      variableName: `input${index}`,
    }));
    const resourceParamModels = params
      .filter((param) => param?.abiKind === 'resource')
      .map((param) => resourceModels.find((resource) => resource.name === (param.resourceName ?? param.logicalType?.type)));
    const returnedResource = cAbi?.returns?.abiKind === 'resource'
      ? resourceModels.find((resource) => resource.name === cAbi.returns.resourceName)
      : null;
    const explicitOutParams = Array.isArray(cAbi?.explicitOutParams) ? cAbi.explicitOutParams : [];
    const operationModel = fn?.isAsyncOperation === true
      && fn?.operationModel?.resultKind === 'void'
      && cAbi?.returns?.abiKind === 'void'
      ? fn.operationModel
      : null;
    const supported = context.isV2 === true
      && ((fn.isAsyncOperation !== true && fn.operationModel == null) || operationModel !== null)
      && params.every((param) => cppMatrixInputSupported(param, resourceModels))
      && (explicitOutParams.length === 0
        || (cAbi?.returns?.abiKind === 'void'
          && explicitOutParams.every((param) => cppMatrixScalarOutSupported(param))))
      && cppMatrixReturnSupported(cAbi?.returns, returnedResource)
      && (cAbi?.returns?.abiKind !== 'resource' || cAbi?.resourceLifecycle === 'create');
    const normalizerName = cppMatrixNormalizerName(cAbi?.returns?.logicalType, namedTypeModels);
    const method = {
      supported,
      methodLiteral: JSON.stringify(fn?.name ?? ''),
      inputLiteral: JSON.stringify(params[0]?.name ?? ''),
      inputParams,
      cName: cAbi?.cName ?? '',
      operationModel,
      requiresAuth: cAbi?.requiresAuth === true,
      contextDeclarationIndex: cAbi?.contextDeclarationIndex ?? 0,
      inputModels: params,
      explicitOutParams,
      resourceParamModels,
      resourceParamModel: resourceParamModels[0] ?? null,
      returnedResource,
      resourceDestroyCName: returnedResource?.destroyCName ?? '',
      resourceLifecycle: cAbi?.resourceLifecycle ?? null,
      resourceParamName: params.find((param) => param?.abiKind === 'resource')?.name ?? '',
      normalizerName,
      returnModel: cAbi?.returns ?? null,
      dispatchBody: '',
      moduleLiteral: JSON.stringify(context.moduleName ?? ''),
    };
    if (supported) method.dispatchBody = buildCppMatrixDispatchBody(method, resourceModels);
    return method;
  });
  const fn = functions.length === 1 ? functions[0] : null;
  const singleMethod = methods.length === 1 ? methods[0] : null;
  const normalizerModels = buildCppMatrixNormalizers(functions, namedTypeModels);
  return {
    supported: methods.some((method) => method.supported),
    requiresThread: methods.some((method) => method.supported && method.operationModel !== null),
    methods,
    normalizerFunctions: renderCppMatrixNormalizers(normalizerModels),
    normalizerModels,
    moduleLiteral: JSON.stringify(context.moduleName ?? ''),
    methodLiteral: JSON.stringify(fn?.name ?? ''),
    inputLiteral: singleMethod?.inputLiteral ?? JSON.stringify(''),
    cName: singleMethod?.cName ?? '',
    requiresAuth: singleMethod?.requiresAuth === true,
    contextDeclarationIndex: singleMethod?.contextDeclarationIndex ?? 0,
  };
}

function cppMatrixInputSupported(param, resourceModels) {
  if (!param || param.direction === 'out') return false;
  if (param.abiKind === 'scalar') {
    return Boolean(param.logicalType?.type && param.scalarDescriptor?.cType);
  }
  if (param.abiKind === 'utf8_json' || param.abiKind === 'string' || param.abiKind === 'bytes') return true;
  if (param.abiKind === 'resource') {
    const resourceName = param.resourceName ?? param.logicalType?.type;
    return Boolean(resourceName && resourceModels.some((resource) => resource.name === resourceName));
  }
  return false;
}

function cppMatrixScalarOutSupported(param) {
  return Boolean(param && param.abiKind === 'scalar' && param.logicalType?.type && param.scalarDescriptor?.cType);
}

function cppMatrixReturnSupported(returns, returnedResource) {
  if (!returns) return false;
  if (returns.abiKind === 'scalar') return Boolean(returns.logicalType?.type && returns.scalarDescriptor?.cType);
  if (returns.abiKind === 'void' || returns.abiKind === 'utf8_json' || returns.abiKind === 'string' || returns.abiKind === 'bytes') return true;
  if (returns.abiKind === 'resource') return Boolean(returnedResource?.cType && returnedResource?.destroyCName);
  return false;
}

function cppMatrixScalarRead(param, expression, variableName) {
  const descriptor = param.scalarDescriptor ?? {};
  const type = descriptor.name ?? param.logicalType?.type;
  const cType = param.scalarDescriptor?.cType ?? 'std::int32_t';
  const width = descriptor.width ?? ({ uint8: 8, int8: 8, uint16: 16, int16: 16, uint32: 32, int32: 32, uint64: 64, int64: 64 }[type] ?? 32);
  const signed = descriptor.signed ?? !String(type).startsWith('uint');
  const reader = descriptor.float ? `jsonline::asDouble(${expression})`
    : type === 'bool' || type === 'boolean' ? `jsonline::asBool(${expression})`
      : signed === false ? `jsonline::asU${width}(${expression})`
        : `jsonline::asI${width}(${expression})`;
  return `const auto ${variableName} = static_cast<${cType}>(${reader});`;
}

function cppMatrixInputSetup(param, index, resourceModels) {
  const variableName = `input${index}`;
  const expression = `request.arg(${JSON.stringify(param.name ?? '')})`;
  if (param.abiKind === 'scalar') return [cppMatrixScalarRead(param, expression, variableName)];
  if (param.abiKind === 'string') return [`const auto ${variableName} = jsonline::asString(${expression});`];
  if (param.abiKind === 'bytes') return [`const auto& ${variableName} = jsonline::asBytes(${expression});`];
  if (param.abiKind === 'utf8_json') {
    const serializer = param.logicalType ? 'toCanonicalJson' : 'toJson';
    return [
      `const auto ${variableName}Document = jsonline::${serializer}(${expression});`,
      `const std::vector<std::uint8_t> ${variableName}(${variableName}Document.begin(), ${variableName}Document.end());`,
    ];
  }
  if (param.abiKind === 'resource') {
    const resourceName = param.resourceName ?? param.logicalType?.type;
    const resource = resourceModels.find((item) => item.name === resourceName);
    return [`auto* ${variableName} = resources.lookupOrNull<${resource.cType}>(${expression}, ${JSON.stringify(resource.name)});`];
  }
  return [];
}

function cppMatrixInputCallArguments(param, index) {
  const variableName = `input${index}`;
  if (param.abiKind === 'scalar' || param.abiKind === 'resource') return [variableName];
  if (param.abiKind === 'utf8_json' || param.abiKind === 'string' || param.abiKind === 'bytes') {
    return [
      `${variableName}.empty() ? nullptr : ${variableName}.data()`,
      `static_cast<std::uint64_t>(${variableName}.size())`,
    ];
  }
  return [];
}

function cppMatrixScalarOutputExpression(returns, variableName = 'output') {
  const type = returns.scalarDescriptor?.name ?? returns.logicalType?.type;
  if (type === 'uint64') return `jsonline::JsonValue::u64(${variableName})`;
  if (type === 'int64') return `jsonline::JsonValue::i64(${variableName})`;
  if (type === 'bool' || type === 'boolean') return `jsonline::JsonValue::booleanValue(${variableName} != 0)`;
  return `jsonline::JsonValue::number(std::to_string(${variableName}))`;
}

function cppMatrixStatusCall(method, callArguments) {
  return `const auto status = ${cppMatrixCanonicalCall(method, callArguments)};`;
}

function cppMatrixTwoPhaseCall(method, callArguments) {
  return `return ${cppMatrixCanonicalCall(method, callArguments)};`;
}

function cppMatrixCanonicalCall(method, callArguments) {
  const argumentsWithContext = [...callArguments];
  if (method.requiresAuth) {
    argumentsWithContext.splice(method.contextDeclarationIndex, 0, 'context.native()');
  }
  return cppMatrixCall(method.cName, argumentsWithContext);
}

function cppMatrixCall(name, callArguments, prefix = null) {
  const values = prefix === null ? callArguments : [prefix, ...callArguments];
  if (values.length === 0) return `${name}()`;
  if (prefix !== null) {
    return `${name}(${prefix}${callArguments.length ? `,\n${callArguments.map((value) => `    ${value}`).join(',\n')}` : ''}\n  )`;
  }
  return `${name}(\n${values.map((value) => `    ${value}`).join(',\n')}\n  )`;
}

function buildCppMatrixDispatchBody(method, resourceModels) {
  if (method.operationModel) return buildCppMatrixOperationDispatchBody(method, resourceModels);

  const lines = [
    'auto context = jsonline::ContextHandle::fromRequest(request);',
    'if (context.status() != OFSN_OK) {',
    '  return jsonline::errorResponse(MODULE_LITERAL, context.status());',
    '}',
  ];
  method.inputModels.forEach((param, index) => lines.push(...cppMatrixInputSetup(param, index, resourceModels)));
  const callArguments = method.inputModels.flatMap(cppMatrixInputCallArguments);
  const explicitOutputs = method.explicitOutParams.map((param) => {
    const cType = param.scalarDescriptor?.cType ?? 'std::int32_t';
    return { param, variableName: `out_${param.name}`, cType };
  });
  explicitOutputs.forEach(({ variableName, cType }) => lines.push(`${cType} ${variableName}{};`));
  callArguments.push(...explicitOutputs.map(({ variableName }) => `&${variableName}`));
  const returns = method.returnModel;
  const optionalReturn = returns.isOptionalReturn === true;
  if (returns.abiKind === 'scalar') {
    const cType = returns.scalarDescriptor?.cType ?? 'std::int32_t';
    lines.push(`${cType} output{};`);
    if (optionalReturn) lines.push('std::int32_t out_present = 0;');
    callArguments.push('&output');
    if (optionalReturn) callArguments.push('&out_present');
    lines.push(cppMatrixStatusCall(method, callArguments));
    lines.push('if (status != OFSN_OK) return jsonline::errorResponse(MODULE_LITERAL, status);');
    if (optionalReturn) {
      lines.push('if (out_present != 0 && out_present != 1) return jsonline::errorResponse(MODULE_LITERAL, OFSN_ERR_INTERNAL);');
      lines.push('if (out_present == 0) return jsonline::successJson(jsonline::JsonValue::null());');
    }
    lines.push(`return jsonline::successJson(${cppMatrixScalarOutputExpression(returns)});`);
  } else if (returns.abiKind === 'resource') {
    const resource = method.returnedResource;
    lines.push(`${resource.cType}* outputHandle = nullptr;`);
    if (optionalReturn) lines.push('std::int32_t out_present = 0;');
    callArguments.push('&outputHandle');
    if (optionalReturn) callArguments.push('&out_present');
    lines.push(cppMatrixStatusCall(method, callArguments));
    lines.push('if (status != OFSN_OK) return jsonline::errorResponse(MODULE_LITERAL, status);');
    if (optionalReturn) {
      lines.push('if (out_present != 0 && out_present != 1) return jsonline::errorResponse(MODULE_LITERAL, OFSN_ERR_INTERNAL);');
      lines.push('if (out_present == 0) return jsonline::successJson(jsonline::JsonValue::null());');
    }
    lines.push('const auto token = resources.insert(outputHandle, ' + `${JSON.stringify(resource.name)}, [](${resource.cType}* raw) {`);
    lines.push(`  static_cast<void>(${method.resourceDestroyCName}(raw));`);
    lines.push('});');
    lines.push('return jsonline::successJson(jsonline::resourceEnvelope(token));');
  } else if (returns.abiKind === 'void') {
    lines.push(cppMatrixStatusCall(method, callArguments));
    lines.push('if (status != OFSN_OK) return jsonline::errorResponse(MODULE_LITERAL, status);');
    if (method.resourceLifecycle === 'destroy') {
      lines.push(`resources.consume(request.arg(${JSON.stringify(method.resourceParamName)}), ${JSON.stringify(method.resourceParamModel?.name ?? '')});`);
    }
    if (explicitOutputs.length > 0) {
      lines.push('std::map<std::string, jsonline::JsonValue, std::less<>> outObject;');
      for (const { param, variableName } of explicitOutputs) {
        lines.push(`outObject.emplace(${JSON.stringify(param.name ?? '')}, ${cppMatrixScalarOutputExpression(param, variableName)});`);
      }
      lines.push('return jsonline::successJson(jsonline::JsonValue::objectValue(std::move(outObject)));');
    } else {
      lines.push('return jsonline::successJson(jsonline::JsonValue::null());');
    }
  } else {
    if (optionalReturn) lines.push('std::int32_t out_present = 0;');
    const result = [
      'const auto result = jsonline::invokeTwoPhase([&](std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) {',
      cppMatrixTwoPhaseCall(method, [
        ...callArguments,
        'output',
        'capacity',
        'length',
        ...(optionalReturn ? ['&out_present'] : []),
      ]),
      '});',
      'if (result.contractFailure) {',
      '  return jsonline::errorResponse(MODULE_LITERAL, result.status, "C ABI two-phase contract failure");',
      '}',
      'if (result.status != OFSN_OK) return jsonline::errorResponse(MODULE_LITERAL, result.status);',
    ];
    if (optionalReturn) {
      result.push('if (out_present != 0 && out_present != 1) return jsonline::errorResponse(MODULE_LITERAL, OFSN_ERR_INTERNAL);');
      result.push('if (out_present == 0) return jsonline::successJson(jsonline::JsonValue::null());');
    }
    lines.push(...result);
    if (returns.abiKind === 'string') {
      lines.push('return jsonline::successJson(jsonline::JsonValue::string(std::string(result.bytes.begin(), result.bytes.end())));');
    } else if (returns.abiKind === 'bytes') {
      lines.push('return jsonline::successBytes(result.bytes);');
    } else {
      const parsed = 'jsonline::parseJsonValue(std::string(result.bytes.begin(), result.bytes.end()))';
      lines.push(method.normalizerName
        ? `return jsonline::successJson(jsonline::tagCanonicalJson(${parsed}, ${method.normalizerName}));`
        : `return jsonline::successJson(${parsed});`);
    }
  }
  return lines.join('\n').replaceAll('MODULE_LITERAL', method.moduleLiteral ?? '');
}

function buildCppMatrixOperationDispatchBody(method, resourceModels) {
  const operation = method.operationModel;
  const lines = [
    'auto context = jsonline::ContextHandle::fromRequest(request);',
    'if (context.status() != OFSN_OK) {',
    '  return jsonline::errorResponse(MODULE_LITERAL, context.status());',
    '}',
  ];
  method.inputModels.forEach((param, index) => lines.push(...cppMatrixInputSetup(param, index, resourceModels)));
  const callArguments = method.inputModels.flatMap(cppMatrixInputCallArguments);
  callArguments.push(' &operation');
  lines.push(`${operation.handleType}* operation = nullptr;`);
  lines.push(`const auto startStatus = ${cppMatrixCanonicalCall(method, callArguments)};`);
  lines.push('if (startStatus != OFSN_OK) return jsonline::errorResponse(MODULE_LITERAL, startStatus);');
  lines.push('if (operation == nullptr) return jsonline::errorResponse(MODULE_LITERAL, OFSN_ERR_INTERNAL);');
  lines.push(`${operation.stateType} operationState{};`);
  lines.push('for (;;) {');
  lines.push(`  const auto pollStatus = ${operation.pollSymbol}(operation, &operationState);`);
  lines.push('  if (pollStatus != OFSN_OK) {');
  lines.push(`    static_cast<void>(${operation.destroySymbol}(operation));`);
  lines.push('    return jsonline::errorResponse(MODULE_LITERAL, pollStatus);');
  lines.push('  }');
  lines.push(`  if (operationState != OFSN_${String(operation.moduleName ?? '').toUpperCase()}_OPERATION_PENDING) break;`);
  lines.push('  std::this_thread::yield();');
  lines.push('}');
  lines.push(`const auto takeStatus = ${operation.takeSymbol}(operation);`);
  lines.push(`const auto destroyStatus = ${operation.destroySymbol}(operation);`);
  lines.push('if (takeStatus != OFSN_OK) return jsonline::errorResponse(MODULE_LITERAL, takeStatus);');
  lines.push('if (destroyStatus != OFSN_OK) return jsonline::errorResponse(MODULE_LITERAL, destroyStatus);');
  lines.push('return jsonline::successJson(jsonline::JsonValue::null());');
  return lines.join('\n').replaceAll('MODULE_LITERAL', method.moduleLiteral ?? '');
}

function cppMatrixNormalizerName(logicalType, namedTypeModels) {
  const type = logicalType?.type;
  return namedTypeModels[type]?.kind === 'struct' ? `tag${type}` : '';
}

function buildCppMatrixNormalizers(functions, namedTypeModels) {
  const names = new Set();
  for (const fn of functions) {
    collectCppMatrixStructNames(fn.cAbi?.returns?.logicalType, namedTypeModels, names);
    for (const param of fn.cAbi?.params ?? []) collectCppMatrixStructNames(param.logicalType, namedTypeModels, names);
  }
  const ordered = [...names].sort();
  return ordered.map((name) => {
    const definition = namedTypeModels[name];
    const dependencies = new Set();
    for (const field of definition.fields ?? []) {
      collectCppMatrixNormalizerReferences(field.logicalType ?? field.type, namedTypeModels, dependencies);
    }
    return {
      name,
      declaration: `jsonline::JsonValue tag${name}(const jsonline::JsonValue& value);`,
      definition: buildCppMatrixNormalizer(name, definition, namedTypeModels),
      dependencies: [...dependencies].sort(),
    };
  });
}

function collectCppMatrixNormalizerReferences(logicalType, namedTypeModels, names) {
  if (!logicalType || typeof logicalType !== 'object') return;
  const type = logicalType.type;
  if (namedTypeModels[type]?.kind === 'struct') {
    names.add(type);
    return;
  }
  for (const key of ['item', 'items', 'key', 'value', 'values']) {
    if (logicalType[key]) collectCppMatrixNormalizerReferences(logicalType[key], namedTypeModels, names);
  }
}

function renderCppMatrixNormalizers(normalizerModels) {
  if (normalizerModels.length === 0) return '';
  const declarations = normalizerModels.map((model) => model.declaration).join('\n');
  const definitions = normalizerModels.map((model) => model.definition).join('\n\n');
  return `${declarations}\n\n${definitions}`;
}

function collectCppMatrixStructNames(logicalType, namedTypeModels, names) {
  if (!logicalType || typeof logicalType !== 'object') return;
  const type = logicalType.type;
  const named = namedTypeModels[type];
  if (named?.kind === 'struct') {
    if (names.has(type)) return;
    names.add(type);
    for (const field of named.fields ?? []) collectCppMatrixStructNames(field.logicalType ?? field.type, namedTypeModels, names);
    return;
  }
  for (const key of ['item', 'items', 'key', 'value', 'values']) {
    if (logicalType[key]) collectCppMatrixStructNames(logicalType[key], namedTypeModels, names);
  }
}

function cppMatrixNormalizeExpression(logicalType, expression, namedTypeModels) {
  const type = logicalType?.type;
  if (namedTypeModels[type]?.kind === 'struct') return `tag${type}(${expression})`;
  if (type === 'uint64') return `jsonline::tagCanonicalU64(${expression})`;
  if (type === 'int64') return `jsonline::tagCanonicalI64(${expression})`;
  if (type === 'bytes') return `jsonline::tagCanonicalBytes(${expression})`;
  if (type === 'optional') {
    const item = cppMatrixNormalizeExpression(logicalType.item, expression, namedTypeModels);
    return `jsonline::tagCanonicalOptional(${expression}, [](const auto& item) { return ${item.replaceAll(expression, 'item')}; })`;
  }
  if (type === 'array' || type === 'set') {
    const item = cppMatrixNormalizeExpression(logicalType.items, 'item', namedTypeModels);
    return `jsonline::tagCanonicalArray(${expression}, [](const auto& item) { return ${item}; })`;
  }
  if (type === 'map' || type === 'record') {
    const item = cppMatrixNormalizeExpression(logicalType.value ?? logicalType.values, 'item', namedTypeModels);
    return `jsonline::tagCanonicalMap(${expression}, [](const auto& item) { return ${item}; })`;
  }
  return expression;
}

function buildCppMatrixNormalizer(name, definition, namedTypeModels) {
  const lines = [
    `inline jsonline::JsonValue tag${name}(const jsonline::JsonValue& value) {`,
    '  if (!value.is_object()) throw std::invalid_argument("canonical JSON object expected");',
    '  auto output = value.object();',
  ];
  for (const field of definition.fields ?? []) {
    const fieldType = field.logicalType ?? field.type;
    const fieldName = JSON.stringify(field.name);
    lines.push(`  auto field_${field.name} = output.find(${fieldName});`);
    lines.push(`  if (field_${field.name} == output.end()) throw std::invalid_argument("canonical JSON field missing");`);
    lines.push(`  field_${field.name}->second = ${cppMatrixNormalizeExpression(fieldType, `field_${field.name}->second`, namedTypeModels)};`);
  }
  lines.push('  return jsonline::JsonValue::objectValue(std::move(output));', '}');
  return lines.join('\n');
}
