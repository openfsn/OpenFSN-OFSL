import { readJson } from '../../lib/ofsl-contract-utils.mjs';
import { selectOfslSdkComposition } from '../../lib/ofsl-package-identity.mjs';

export function buildV2PublicTypeBindings(registry, moduleName, failures) {
  const familyValueBindings = (registry.familyValueBindings ?? [])
    .filter((binding) => binding.consumerUnit === moduleName && binding.exposure === 'sdk_only')
    .map((binding) => enrichV2PublicTypeBinding(binding, registry));
  const canonicalTypeBindings = [];
  for (const binding of familyValueBindings) {
    const ownerModule = registry.modules?.[binding.ownerUnit];
    if (!ownerModule?.idl) {
      failures.push(`familyValueBindings.${binding.wireType}: owner unit ${binding.ownerUnit} has no IDL`);
      continue;
    }
    const ownerIdl = readJson(ownerModule.idl);
    for (const [logicalType, definition] of Object.entries(ownerIdl.types ?? {})) {
      if (definition?.exposure === 'internal') continue;
      canonicalTypeBindings.push(enrichV2PublicTypeBinding({
        ...binding,
        logicalType,
        wireType: `${logicalType}Wire`,
      }, registry));
    }
  }
  return {
    familyValueBindings,
    canonicalTypeBindings,
    cppIncludes: [...new Set(familyValueBindings.map((binding) => binding.cppInclude).filter(Boolean))].sort(),
  };
}

export function attachV2PublicTypeBindings(context, bindings) {
  const allBindings = [
    ...(bindings.canonicalTypeBindings ?? []),
    ...(bindings.familyValueBindings ?? []),
  ];
  context.cppV2PublicTypeBindings = Object.fromEntries(allBindings.map((binding) => [
    binding.wireType,
    `::openfsn::${binding.ownerUnit}::${binding.logicalType}`,
  ]));
  context.tsV2PublicTypeBindings = Object.fromEntries(
    allBindings.map((binding) => [binding.wireType, binding.logicalType]),
  );
  context.cppPublicTypeIncludes = bindings.cppIncludes ?? [];
}

function enrichV2PublicTypeBinding(binding, registry) {
  const ownerModule = registry.modules?.[binding.ownerUnit];
  const composition = selectOfslSdkComposition(registry, binding.ownerUnit)?.composition;
  return {
    ...binding,
    tsModuleSpecifier: composition?.identity?.packageName ?? composition?.packageName ?? null,
    cppInclude: ownerModule?.sdkSurface ? `"${ownerModule.sdkSurface}Types.hpp"` : null,
  };
}
// 统一解析 family Wire 到逻辑公开类型的受管绑定。
