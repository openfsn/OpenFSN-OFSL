// 构建 TypeScript DTO sidecar 中跨 owner 与 runtime 的类型导入。
export function buildTsDtoTypeImportList(context, failures) {
  if (!context.isV2) return [];

  const declaredTypeNames = new Set([
    ...context.enumTypeModelList,
    ...context.namedTypeModelList,
    ...context.resultModelList,
  ].map((model) => model.name));
  const referencedTypeNames = new Set();
  const visitedCallbackTypes = new Set();
  const publicTypeBindings = context.tsV2PublicTypeBindings ?? {};

  const visitType = (typeRef) => {
    if (!typeRef || typeof typeRef !== 'object' || typeof typeRef.type !== 'string') return;
    const typeName = typeRef.type;
    if (Object.prototype.hasOwnProperty.call(publicTypeBindings, typeName)) return;
    if (typeName === 'array' || typeName === 'set') {
      visitType(typeRef.items);
      return;
    }
    if (typeName === 'optional') {
      visitType(typeRef.item);
      return;
    }
    if (typeName === 'map') {
      visitType(typeRef.value);
      return;
    }

    const namedTypeModel = context.namedTypeModels?.[typeName];
    if (!namedTypeModel) return;
    if (namedTypeModel.kind === 'callback') {
      if (visitedCallbackTypes.has(typeName)) return;
      visitedCallbackTypes.add(typeName);
      for (const parameter of namedTypeModel.params ?? []) visitType(parameter.type);
      visitType(namedTypeModel.returns);
      return;
    }
    if (!declaredTypeNames.has(typeName)) referencedTypeNames.add(typeName);
  };

  for (const model of [...context.namedTypeModelList, ...context.resultModelList]) {
    for (const field of model.fields ?? []) visitType(field.logicalType);
  }

  const ownerPartsByOwner = new Map(context.tsSdkOwnerParts.map((part) => [part.owner, part]));
  const importsByModuleSpecifier = new Map();
  if (containsJsonValue([...context.namedTypeModelList, ...context.resultModelList])) {
    importsByModuleSpecifier.set('@openfsn/ofsl-runtime', ['JsonValue']);
  }
  for (const typeName of [...referencedTypeNames].sort(compareOrdinalText)) {
    const typeModel = context.namedTypeModels[typeName];
    const ownerPart = ownerPartsByOwner.get(typeModel?.publicOwner);
    if (!ownerPart || ownerPart.className !== typeName || ownerPart.typeKind !== typeModel?.kind
      || typeof ownerPart.moduleSpecifier !== 'string' || ownerPart.moduleSpecifier.length === 0) {
      failures.push(`TypeScript DTO 引用的命名类型 ${typeName} 缺少匹配的 owner 模块路径`);
      continue;
    }
    const names = importsByModuleSpecifier.get(ownerPart.moduleSpecifier) ?? [];
    names.push(typeName);
    importsByModuleSpecifier.set(ownerPart.moduleSpecifier, names);
  }

  return [...importsByModuleSpecifier.entries()]
    .sort(([left], [right]) => compareOrdinalText(left, right))
    .map(([moduleSpecifier, names]) => {
      const orderedNames = names.sort(compareOrdinalText);
      return { moduleSpecifier, namesList: orderedNames.join(', ') };
    });
}

export function containsJsonValue(value) {
  if (value === null || typeof value !== 'object') return false;
  return value.type === 'json_value' || Object.values(value).some(containsJsonValue);
}

function compareOrdinalText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
