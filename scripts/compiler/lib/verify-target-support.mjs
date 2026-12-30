// VerifyIR 属性策略校验模块：集中校验函数 attributes，并将 v2.1 服务/方法级 6 维 targetSupport（VIR-024）委托给唯一真源 @openfsn/ofsl-dsl-compiler。
import { validateTargetSupport as validateTargetSupportSsot } from '@openfsn/ofsl-dsl-compiler';
import { getPermissionPolicy, isPermissionAllowed } from './build-semantic-model.mjs';
import { isSortedUnique } from './common.mjs';
import { permissionRequirements } from './permission-metadata.mjs';

/**
 * 校验 v2.1 IR 中 service.attributes.targetSupport 与每个 function.attributes.targetSupport（VIR-024）。
 */
export function validateTargetSupport(ir, failures, typeProfile, helpers) {
  validateTargetSupportSsot(ir, failures, typeProfile, helpers);
}

/**
 * 校验函数级 async、deferred、capture_entry_time、thread_safe 与 requires 属性策略。
 */
export function validateFunctionAttributes(ir, failures, typeProfile, { addFailure, isPlainObject }) {
  const serviceEntries = Object.entries(ir?.services ?? {});
  for (const [serviceName, service] of serviceEntries) {
    for (const [fnName, fn] of Object.entries(service?.functions ?? {})) {
      const path = `services.${serviceName}.functions.${fnName}.attributes`;
      if (!isPlainObject(fn?.attributes)) {
        addFailure(failures, 'VIR-015', `${path} must exist`);
        continue;
      }
      if (!Object.hasOwn(fn.attributes, 'async')) {
        addFailure(failures, 'VIR-015', `${path}.async must exist`);
      }
      if (Object.hasOwn(fn.attributes, 'deferred') && typeof fn.attributes.deferred !== 'boolean') {
        addFailure(failures, 'VIR-023', `${path}.deferred must be a boolean`);
      }
      if (fn.attributes.deferred === true && fn.attributes.async !== true) {
        addFailure(failures, 'VIR-023', `${path}.deferred true requires async true`);
      }
      if (Object.hasOwn(fn.attributes, 'capture_entry_time')
          && (fn.attributes.capture_entry_time !== true || typeProfile.irVersion !== '2.1'
            || fn.attributes.async !== true || fn.attributes.deferred === true
            || typeof fn.generatedCoreAnchor !== 'string'
            || Object.hasOwn(fn, 'asyncPublicMethod'))) {
        addFailure(failures, 'VIR-023', `${path}.capture_entry_time requires a supported ordinary v2.1 async Core anchor`);
      }
      if (typeProfile.name === 'v2' && !Object.hasOwn(fn.attributes, 'thread_safe')) {
        addFailure(failures, 'VIR-023', `${path}.thread_safe must exist for v2`);
      }
      if (!Object.hasOwn(fn.attributes, 'requires')) {
        addFailure(failures, 'VIR-015', `${path}.requires must exist`);
        continue;
      }
      const requirements = permissionRequirements(fn.attributes, typeProfile.irVersion);
      if (!Array.isArray(requirements)) {
        addFailure(failures, 'VIR-015', `${path}.requires must be an array`);
        continue;
      }
      if (!isSortedUnique(requirements)) {
        addFailure(failures, 'VIR-018', `${fnName}: attributes.requires must be sorted and unique`);
      }
      const permissionPolicy = getPermissionPolicy(ir.module, fnName, fn.publicVerb);
      for (const permission of requirements) {
        if (!isPermissionAllowed(permission, permissionPolicy)) {
          addFailure(failures, 'VIR-023', `${fnName}: attributes.requires contains non-canonical permission ${permission}`);
        }
      }
    }
  }
}
