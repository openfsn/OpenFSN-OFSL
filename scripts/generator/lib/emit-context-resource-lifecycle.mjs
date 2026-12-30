// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/resource-handle-lifetime
import { permissionRequirements } from '../../compiler/lib/permission-metadata.mjs';
import {
  expectedPublicCSymbol,
  isCanonicalResourceLifecycleDestroyCSymbol,
  isSubjectOnlyPublicVerb,
  resourceCStemFromDestroySymbol,
  resolveFamilyUnitCSymbolNamespace,
} from '../../compiler/lib/v2-public-surface-registry.mjs';

export function buildResourceLifecycleModel({ idl, moduleName, service, failures = [] }) {
  const resourceModels = Object.entries(idl.types ?? {})
    .filter(([, definition]) => definition?.kind === 'resource')
    .map(([name, definition]) => {
      const createFunction = service?.functions?.[definition.lifecycle?.create];
      const destroyFunction = service?.functions?.[definition.lifecycle?.destroy];
      const ownerCleanupFunction = service?.functions?.[definition.lifecycle?.ownerCleanup];
      const createCStem = resourceLifecycleCStem(createFunction, moduleName);
      const familyUnit = resolveFamilyUnitCSymbolNamespace(moduleName);
      const destroyRequiresAuth = (permissionRequirements(destroyFunction?.attributes, idl.idlVersion) ?? []).length > 0;
      const destroyCStem = familyUnit
        ? !destroyRequiresAuth && isCanonicalResourceLifecycleDestroyCSymbol(destroyFunction?.cSymbol, moduleName)
          ? resourceCStemFromDestroySymbol(destroyFunction.cSymbol)
          : null
        : !destroyRequiresAuth ? resourceLifecycleCStem(destroyFunction, moduleName) : null;
      if (!createCStem || (!destroyCStem && !destroyRequiresAuth)
          || (!familyUnit && destroyCStem && createCStem !== destroyCStem)) {
        failures.push(`${moduleName}.${name}: resource lifecycle create/destroy cSymbol 非 canonical`);
        return null;
      }
      const resourceCStem = destroyCStem ?? createCStem;
      const destroyCName = destroyRequiresAuth ? null : destroyFunction.cSymbol;
      return {
        name,
        cPrefix: `ofsn_${moduleName}`,
        contextType: `ofsn_${moduleName}_t`,
        cType: `ofsn_${resourceCStem}_t`,
        cTag: `ofsn_${resourceCStem}`,
        destroyCName,
        ownerCleanupCName: ownerCleanupFunction?.cSymbol ?? null,
        lifecycle: definition.lifecycle,
      };
    })
    .filter(Boolean);
  const resourceCHeaderTypedefs = resourceModels.length === 0
    ? ''
    : `\n${resourceModels.map((resource) => `typedef struct ${resource.cTag} ${resource.cType};`).join('\n')}`;
  return { resourceModels, resourceCHeaderTypedefs };
}

function resourceLifecycleCStem(fn, moduleName) {
  if (!fn || typeof fn.publicSubject !== 'string' || isSubjectOnlyPublicVerb(fn.publicVerb)) return null;
  const expected = expectedPublicCSymbol(fn.publicSubject, fn.publicVerb, {
    moduleName,
    directResourceBoundary: true,
  });
  const suffix = `_${fn.publicVerb}`;
  if (fn.cSymbol !== expected || !expected.startsWith('ofsn_') || !expected.endsWith(suffix)) return null;
  return expected.slice('ofsn_'.length, -suffix.length);
}
