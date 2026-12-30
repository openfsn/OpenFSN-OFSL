// managed 入口只机械消费已 Verify 的 route、权限定义和 owned transport。
import { buildContextPermissionChecks } from './context-permission-checks.mjs';

const pascal = (name) => name[0].toUpperCase() + name.slice(1);
const names = (declarations) => declarations.map((declaration) => declaration.match(/([A-Za-z_]\w*)\s*$/u)[1]);

export function managedTypedInput(param, moduleName, fnName) {
  if (param.abiKind !== 'utf8_json') return null;
  const optional = param.logicalType?.type === 'optional' && param.logicalType.item?.type === 'uint64';
  const alias = param.cppCanonicalJson?.alias ?? (optional ? `${pascal(fnName)}${pascal(param.name)}` : param.logicalType.type);
  return {
    type: optional ? 'std::optional<std::uint64_t>' : `ofsl::${moduleName}::${alias}`,
    decoder: `ofsl::${moduleName}::generatedCanonicalDecode${alias}`,
    value: `${param.cName}_owned`,
    byValue: optional,
  };
}

export function managedCoreParameters(fn, moduleName) {
  return fn.cAbi.params.flatMap((param) => {
    if (param.cppCanonicalValidationDescriptor) return ['const ofsl::ofstd::CanonicalJsonValue&', 'uint64_t'];
    const typed = managedTypedInput(param, moduleName, fn.name);
    return typed ? [`${typed.byValue ? '' : 'const '}${typed.type}${typed.byValue ? '' : '&'} ${param.cName}`] : param.cDecls;
  });
}

export function buildManagedCAbiGlueBody({ fn, cAbi, context, inputChecks, outputChecks }) {
  const permissionOptions = { attributes: fn.attributes, definitions: context.idl.permissionDefinitions ?? [] };
  const route = buildContextPermissionChecks([], { ...permissionOptions, requiresAuth: cAbi.requiresAuth, routeOnly: true });
  const checks = buildContextPermissionChecks(cAbi.requires, { ...permissionOptions, skipRoute: true });
  const decodes = [];
  const arguments_ = ['context'];
  for (const param of cAbi.params) {
    const typed = managedTypedInput(param, context.moduleName, fn.name);
    if (!typed) { arguments_.push(...names(param.cDecls)); continue; }
    decodes.push(`  ${typed.type} ${typed.value}{};\n  {\n    const auto decode_status = ${typed.decoder}(${param.cName}, ${param.cName}_len, &${typed.value});\n    if (decode_status != OFSN_OK) return decode_status;\n  }`);
    arguments_.push(typed.value);
  }
  arguments_.push(...cAbi.explicitOutParams.flatMap((param) => names(param.cDecls)), ...names(cAbi.returns.cDecls));
  const selector = fn.attributes.requires?.select;
  let selected = '';
  if (selector) {
    const param = cAbi.params.find((item) => item.name === selector.parameter);
    const value = `${managedTypedInput(param, context.moduleName, fn.name).value}.${selector.field}`;
    selected = selector.cases.map((entry, index) => `${index ? '  else' : '  '} if (${value} == ${JSON.stringify(entry.value)}) {\n${buildContextPermissionChecks(entry.all, { ...permissionOptions, skipRoute: true })}\n  }`).join('\n')
      + '\n  else return OFSN_ERR_INVALID_ARG;';
  }
  const token = fn.resourceCompanion?.resource === 'return' ? cAbi.explicitOutParams[0] : null;
  const reserve = token ? `  if (${token.cName}_cap < ${fn.resourceCompanion.byteLength} || ${token.cName}_buf == nullptr) {\n    *${token.cName}_len = ${fn.resourceCompanion.byteLength};\n    return OFSN_ERR_BUFFER_TOO_SMALL;\n  }` : '';
  return `${cAbi.signature} {\n${[inputChecks, outputChecks, route, ...decodes, checks, selected, reserve].filter(Boolean).join('\n')}\n  const auto core_status = ${fn.generatedCoreAnchor}(${arguments_.join(', ')});\n${fn.attributes.permissionDenied === 'false' ? '  if (core_status == OFSN_ERR_PERMISSION_DENIED) { *out_value = 0; return OFSN_OK; }\n' : ''}  return core_status;\n}\n`;
}
