// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/generator-sdk
// named callback 的 C carrier 与唯一 envelope bridge 模型，主上下文只负责组装。

import { toSnakeCase } from './emit-context-format.mjs';
import { generatorPrimitiveDescriptor } from './primitive-type-projection.mjs';

export function buildCallbackTypeModels({ types, moduleName, cPrefix, failures }) {
  return Object.entries(types).filter(([, definition]) => definition?.kind === 'callback').map(([name, definition]) => {
    const snake = toSnakeCase(name).replace(/^_/, '');
    const fnType = `${cPrefix}_${snake}_fn`;
    const releaseType = `${cPrefix}_${snake}_release_fn`;
    const params = (definition.params ?? []).map((param) => callbackInputCarrier(param, types, cPrefix, failures));
    const returnType = types[definition.returns?.type];
    if (returnType?.kind !== 'struct') failures.push(`types.${name}.returns must name a struct callback result`);
    const outputs = (returnType?.fields ?? []).flatMap((field) => callbackOutputCarrier(field, types, cPrefix, failures));
    const typedefs = [
      `typedef ofsn_status_t (*${fnType})(void* user_data, ${[...params.flatMap((item) => item.cDecls), ...outputs.flatMap((item) => item.cDecls)].join(', ')});`,
      `typedef void (*${releaseType})(void* user_data);`,
    ].join('\n');
    return {
      name,
      fnType,
      releaseType,
      params,
      outputs,
      returnName: definition.returns?.type,
      typedefs,
      bridgeConstruction(cName) {
        return `    auto ${cName}_owner = std::make_shared<ofsl::runtime::CallbackOwner<${fnType}, ${releaseType}>>(${cName}, ${cName}_release, ${cName}_user_data);`;
      },
      envelopeInitialization(cName) {
        const lambdaParams = params.map((item) => `${item.cppType} ${item.name}`).join(', ');
        const invokeArgs = params.flatMap((item) => item.invokeArgs).join(', ');
        const outputDecls = outputs.map((item) => item.cppDeclaration).join('\n      ');
        const outputArgs = outputs.flatMap((item) => item.invokeArgs).join(', ');
        const ownership = outputs.map((item) => item.ownershipCode).filter(Boolean).join('\n      ');
        const validateAndCopy = outputs.map((item) => item.copyCode).filter(Boolean).join('\n      ');
        const constructorArgs = outputs.map((item) => item.constructorExpression).join(', ');
        return `    ofsl_lifecycle_envelope->callback_owner = ${cName}_owner;
    ofsl_lifecycle_envelope->callback_invoke = [](const std::shared_ptr<void>& erased_owner, ${lambdaParams}) -> ofsl::${moduleName}::${definition.returns?.type} {
      const auto ${cName}_owner = std::static_pointer_cast<ofsl::runtime::CallbackOwner<${fnType}, ${releaseType}>>(erased_owner);
      ${outputDecls}
      const ofsn_status_t callback_status = ${cName}_owner->function()(${cName}_owner->userData(), ${invokeArgs}${invokeArgs && outputArgs ? ', ' : ''}${outputArgs});
      ${ownership}
      if (callback_status != OFSN_OK) throw ofsl::runtime::CallbackStatusError(callback_status);
      ${validateAndCopy}
      return ofsl::${moduleName}::${definition.returns?.type}{${constructorArgs}};
    };`;
      },
    };
  });
}

function callbackInputCarrier(param, types, cPrefix, failures) {
  const type = param.type?.type;
  const descriptor = generatorPrimitiveDescriptor(type);
  const enumDef = types[type];
  if (descriptor?.wireClass === 'scalar' || enumDef?.kind === 'enum') {
    const cType = enumDef?.kind === 'enum' ? `${cPrefix}_${toSnakeCase(type).replace(/^_/, '')}_t` : descriptor.cType;
    return { name: param.name, cDecls: [`${cType} ${toSnakeCase(param.name)}`], cppType: `${cType}`, invokeArgs: [param.name] };
  }
  if (type === 'bytes' || type === 'string') {
    const pointer = type === 'string' ? 'const char*' : 'const uint8_t*';
    const name = toSnakeCase(param.name);
    return { name: param.name, cDecls: [`${pointer} ${name}`, `uint64_t ${name}_len`], cppType: 'const std::vector<std::uint8_t>&', invokeArgs: [`${param.name}.empty() ? nullptr : ${param.name}.data()`, `static_cast<std::uint64_t>(${param.name}.size())`] };
  }
  failures.push(`types callback param ${param.name}: unsupported carrier ${type}`);
  return { name: param.name, cDecls: ['const uint8_t* invalid', 'uint64_t invalid_len'], cppType: 'const std::vector<std::uint8_t>&', invokeArgs: ['nullptr', '0'] };
}

function callbackOutputCarrier(field, types, cPrefix, failures) {
  const type = field.type?.type;
  const descriptor = generatorPrimitiveDescriptor(type);
  const enumDef = types[type];
  const name = toSnakeCase(field.name);
  if (descriptor?.wireClass === 'scalar' || enumDef?.kind === 'enum') {
    const cType = enumDef?.kind === 'enum' ? `${cPrefix}_${toSnakeCase(type).replace(/^_/, '')}_t` : descriptor.cType;
    return [{ name: field.name, cDecls: [`${cType}* out_${name}`], cppDeclaration: `${cType} out_${name}{};`, invokeArgs: [`&out_${name}`], copyCode: '', constructorExpression: `out_${name}` }];
  }
  if (type === 'bytes') {
    return [{ name: field.name, cDecls: [`uint8_t** out_${name}`, `uint64_t* out_${name}_len`], cppDeclaration: `std::uint8_t* out_${name} = nullptr;\n      std::uint64_t out_${name}_len = 0;`, invokeArgs: [`&out_${name}`, `&out_${name}_len`], ownershipCode: `std::unique_ptr<void, void(*)(void*)> owned_${name}(out_${name}, &ofsn_free);`, copyCode: `if (out_${name} == nullptr && out_${name}_len != 0) throw ofsl::runtime::CallbackStatusError(OFSN_ERR_NULL_PTR);\n      if (out_${name}_len > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) throw ofsl::runtime::CallbackStatusError(OFSN_ERR_RESOURCE_EXHAUSTED);\n      std::vector<std::uint8_t> copied_${name};\n      if (out_${name}_len > 0) copied_${name}.assign(out_${name}, out_${name} + static_cast<std::size_t>(out_${name}_len));`, constructorExpression: `std::move(copied_${name})` }];
  }
  failures.push(`types callback result ${field.name}: unsupported carrier ${type}`);
  return [];
}
