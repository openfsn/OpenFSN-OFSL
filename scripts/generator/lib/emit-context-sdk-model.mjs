// SDK target 模型辅助：集中公开类型投影与宿主输入准备，不拥有 C ABI carrier 分类。

import { toSnakeCase } from './emit-context-format.mjs';

export function buildTypescriptScalarValidationStatement(param) {
  if (param.enumModel) return `    assert${param.enumModel.name}(${param.name});`;
  const descriptor = param.scalarDescriptor ?? {};
  if (descriptor.name === 'bool') return '';
  if (descriptor.width === 64 && !descriptor.float) {
    const min = descriptor.signed ? '-9223372036854775808n' : '0n';
    const max = descriptor.signed ? '9223372036854775807n' : '18446744073709551615n';
    return `    if (typeof ${param.name} !== 'bigint' || ${param.name} < ${min} || ${param.name} > ${max}) throw new RangeError('${param.name} is out of range');`;
  }
  if (descriptor.float) {
    const finite = `typeof ${param.name} !== 'number' || !Number.isFinite(${param.name})`;
    const range = descriptor.width === 32
      ? ` || ${param.name} < -3.4028234663852886e38 || ${param.name} > 3.4028234663852886e38`
      : '';
    return `    if (${finite}${range}) throw new RangeError('${param.name} is out of range');`;
  }
  const magnitude = 2 ** (descriptor.width - (descriptor.signed ? 1 : 0));
  const min = descriptor.signed ? -magnitude : 0;
  const max = descriptor.signed ? magnitude - 1 : magnitude - 1;
  return `    if (!Number.isInteger(${param.name}) || ${param.name} < ${min} || ${param.name} > ${max}) throw new RangeError('${param.name} is out of range');`;
}

export function buildCppJsonEncodeStatement(param) {
  if (param?.abiKind !== 'utf8_json') return '';
  return `  const auto ${toSnakeCase(param.name)}_json = encodeJson(${param.name});`;
}

export function sdkTypeForTarget(model, target, fallbackForAbiKind) {
  if ((model?.abiKind === 'scalar'
      || model?.abiKind === 'resource'
      || model?.abiKind === 'callback'
      || model?.abiKind === 'utf8_json'
      || model?.isOptionalReturn)
      && model?.publicTypes?.[target]) {
    return model.publicTypes[target];
  }
  return fallbackForAbiKind(model?.abiKind);
}

export function namedStructTypeName(logicalType, context = {}) {
  const candidate = logicalType?.type === 'optional' ? logicalType.item?.type : logicalType?.type;
  if (!candidate || ['array', 'map', 'bool', 'int32', 'uint32', 'int64', 'uint64', 'float32', 'float64', 'string', 'bytes', 'void'].includes(candidate)) return '';
  const model = context.namedTypeModels?.[candidate];
  if (model && model.kind !== 'struct') return '';
  return candidate;
}

export function cppParamTypeForSdk(param) {
  if (param?.abiKind === 'resource') return param.publicTypes?.cpp_sdk ?? 'void*';
  if (param?.abiKind === 'callback') return param.publicTypes?.cpp_sdk ?? 'void*';
  if (param?.abiKind === 'scalar') return param.publicTypes?.cpp_sdk ?? 'void';
  if (param?.abiKind === 'string') return '::openfsn::StringView';
  if (param?.abiKind === 'utf8_json' && param.publicTypes?.cpp_sdk) return `const ${param.publicTypes.cpp_sdk}&`;
  return '::openfsn::ByteSpan';
}

export function cppTypeForAbiKind(abiKind) {
  if (abiKind === 'void') return 'void';
  if (abiKind === 'string' || abiKind === 'utf8_json') return '::openfsn::String';
  if (abiKind === 'resource') return 'void*';
  return '::openfsn::Bytes';
}
