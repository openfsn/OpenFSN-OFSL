import { resolveTypeProfile } from './type-registry.mjs';

// EmitIR：将语义模型转成 IR 骨架。保持原脚本中服务/函数布局与签名字段，方便 `check:compiler` 比对旧制品。
export function emitIr(semanticModel, profile = 'v1') {
  const typeProfile = resolveTypeProfile(profile);
  const { _provenance } = semanticModel;
  return {
    $schema: typeProfile.irSchemaPath,
    irVersion: typeProfile.irVersion,
    module: semanticModel.module,
    namespace: semanticModel.namespace,
    ...(typeProfile.irVersion === '2.1' ? { permissionDefinitions: semanticModel.permissionDefinitions ?? [] } : {}),
    ...(semanticModel.contract?.kind === 'foundation' ? { contract: projectFoundationContract(semanticModel.contract, typeProfile) } : {}),
    since: semanticModel.since,
    types: projectNamedTypes(semanticModel.types ?? {}, typeProfile),
    errors: {
      values: semanticModel.errors,
    },
    services: {
      [semanticModel.serviceName]: {
        lifecycle: semanticModel.contract?.kind === 'foundation'
          ? { create: false, destroy: false }
          : { create: true, destroy: true },
        ...(typeProfile.irVersion === '2.1' ? {
          attributes: semanticModel.serviceTargetSupport !== undefined
            ? { targetSupport: structuredClone(semanticModel.serviceTargetSupport) }
            : {},
        } : {}),
        functions: Object.fromEntries(
          semanticModel.functions.map((fn) => [
            fn.name,
            {
              params: fn.params,
              returns: fn.returns,
              errors: fn.errors,
              ...(fn.resource_result ? { resource_result: fn.resource_result } : {}),
              ...(fn.resourceCompanion ? { resourceCompanion: fn.resourceCompanion } : {}),
              ...(typeProfile.name === 'v2' ? projectPublicMetadata(fn) : {}),
              attributes: projectAttributes(fn.attributes, typeProfile),
            },
          ]),
        ),
      },
    },
    encoding: {
      composite: 'utf8_json',
    },
    _canonicalized: true,
    ...( _provenance ? { _provenance } : {}),
    _passes: {
      ParsePass: true,
      SemanticPass: true,
      TypeCheckPass: true,
      EmitIRPass: true,
      IRCanonicalize: true,
      VerifyIRPass: true,
    },
  };
}

function projectAttributes(attributes, typeProfile) {
  const { select, authorizationRoute, targetSupport, ...legacy } = attributes;
  if (typeProfile.irVersion !== '2.1') return legacy;
  return {
    ...legacy,
    ...(authorizationRoute !== undefined ? { authorizationRoute } : {}),
    requires: { all: attributes.requires, ...(select !== undefined ? { select } : {}) },
    ...(targetSupport !== undefined ? { targetSupport: structuredClone(targetSupport) } : {}),
  };
}

function projectPublicMetadata(fn) {
  return Object.fromEntries(
    ['action', 'exposure', 'publicOwner', 'publicSubject', 'publicVerb', 'cSymbol', 'publicMethod', 'asyncPublicMethod', 'generatedCoreAnchor']
      .filter((key) => Object.hasOwn(fn, key))
      .map((key) => [key, fn[key]]),
  );
}

function projectNamedTypes(types, typeProfile) {
  if (typeProfile.name === 'v2') return types;
  return Object.fromEntries(
    Object.entries(types).map(([name, typeDef]) => [
      name,
      Object.fromEntries(Object.entries(typeDef).filter(([key]) => !['action', 'exposure', 'publicOwner', 'resourceCapability', 'threadSafe'].includes(key))),
    ]),
  );
}

function projectFoundationContract(contract, typeProfile) {
  if (typeProfile.name === 'v2') return structuredClone(contract);
  return {
    ...contract,
    globalSymbols: (contract.globalSymbols ?? []).map(({ v2, ...symbol }) => symbol),
  };
}
