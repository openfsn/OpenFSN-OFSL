// 由唯一 VerifyIRPass 调用的资源生命周期校验；不建立第二轮验证。
import { permissionRequirements } from './permission-metadata.mjs';
export function validateResourceLifecycles(ir, catalog, failures, { addFailure, isPlainObject, resolveCanonicalServiceFunctions }) {
  const resourceEntries = Array.from(catalog.entries()).filter(([, typeDef]) => typeDef.kind === 'resource');
  if (resourceEntries.length === 0) {
    return;
  }

  const functions = resolveCanonicalServiceFunctions(ir);
  if (!functions) {
    addFailure(
      failures,
      'VIR-009',
      'resource lifecycle requires exactly one canonical service before resolving lifecycle functions',
    );
    return;
  }
  const ownerCleanups = new Set();
  for (const [typeName, typeDef] of resourceEntries) {
    const lifecycle = typeDef.lifecycle;
    if (!isPlainObject(lifecycle)) {
      addFailure(failures, 'VIR-009', `types.${typeName}.lifecycle must define create/destroy`);
      continue;
    }
    for (const field of ['create', 'destroy']) {
      const target = lifecycle[field];
      const targetFunction = typeof target === 'string' ? functions.get(target) : null;
      if (!targetFunction) {
        addFailure(failures, 'VIR-009', `types.${typeName}.lifecycle.${field} must reference a local service function`);
        continue;
      }
      validateResourceLifecycleFunctionShape(typeName, field, targetFunction, failures, addFailure);
    }
    if (lifecycle.ownerCleanup !== undefined) {
      ownerCleanups.add(lifecycle.ownerCleanup);
      const cleanup = functions.get(lifecycle.ownerCleanup);
      if (!cleanup || cleanup.params?.length !== 0 || cleanup.returns?.type !== 'void'
          || cleanup.exposure !== 'native_runtime_abi'
          || cleanup.cSymbol !== `ofsn_${ir.module}_owner_cleanup`
          || permissionRequirements(cleanup.attributes, ir.irVersion)?.length !== 0
          || cleanup.attributes?.async === true || cleanup.attributes?.deferred === true) {
        addFailure(failures, 'VIR-009', `types.${typeName}.lifecycle.ownerCleanup 必须引用本单元 native_runtime_abi 同步无参 void 清理且 requires=[]`);
      }
    }
  }
  if (ownerCleanups.size > 1) {
    addFailure(failures, 'VIR-009', 'resource lifecycle.ownerCleanup 在同一单元内必须引用唯一共享清理函数');
  }
}

function validateResourceLifecycleFunctionShape(typeName, field, fn, failures, addFailure) {
  const params = Array.isArray(fn?.params) ? fn.params : [];
  if (field === 'create') {
    if (fn?.returns?.type !== typeName) {
      addFailure(failures, 'VIR-009', `types.${typeName}.lifecycle.create must directly return resource ${typeName}`);
    }
    if (!params.every((param) => param?.direction === undefined || param.direction === 'in')) {
      addFailure(failures, 'VIR-009', `types.${typeName}.lifecycle.create must accept only ordinary input parameters`);
    }
    return;
  }

  const handle = params[0];
  const hasMatchingHandle = params.length === 1
    && (handle?.direction === undefined || handle.direction === 'in')
    && handle?.type?.type === typeName;
  if (!hasMatchingHandle) {
    addFailure(failures, 'VIR-009', `types.${typeName}.lifecycle.destroy must accept exactly one ${typeName} handle`);
  }
  if (fn?.returns?.type !== 'void') {
    addFailure(failures, 'VIR-009', `types.${typeName}.lifecycle.destroy must return void`);
  }
}
