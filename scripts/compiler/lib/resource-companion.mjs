// R2 只开放显式 owner/resource/固定 companion 关联，不按符号或参数名补语义。
import { parsePermissionJson } from './permission-metadata.mjs';
const DESCRIPTOR_KEYS = ['ownerParameter', 'resource', 'companionParameter', 'byteLength', 'cleanup'];
const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const direct = (parameter, type, out = false) => parameter?.type?.type === type
  && Object.keys(parameter.type).every((key) => key === 'type' || (key === 'ownership' && parameter.type.ownership === 'borrow')) && parameter.direction === (out ? 'out' : undefined);

export function readResourceTransportMetadata(tags, path, name, failures) {
  const result = {};
  const attributes = {};
  for (const [tag, assign] of [
    ['ofsl.resource_companion', (value) => {
      const descriptor = parsePermissionJson(value);
      if (!object(descriptor)) throw new Error('descriptor 必须是对象');
      result.resourceCompanion = descriptor;
    }],
    ['ofsl.owned_request', (value) => { attributes.ownedRequest = { parameter: value }; }],
    ['ofsl.permission_denied', (value) => { attributes.permissionDenied = value; }],
  ]) {
    const values = tags.get(tag) ?? [];
    if (values.length === 0) continue;
    if (values.length !== 1 || !values[0].trim()) {
      failures.push(`${path}: ${name} @${tag} 必须恰好声明一次`);
      continue;
    }
    try { assign(values[0].trim()); } catch { failures.push(`${path}: ${name} @${tag} 必须是合法 JSON 对象`); }
  }
  return { ...result, attributes };
}

export function isResourceCompanionOutput(fn, parameter) {
  return fn.resourceCompanion?.resource === 'return'
    && fn.resourceCompanion.companionParameter === parameter.name
    && parameter.direction === 'out' && parameter.type?.type === 'bytes';
}

export function validResourceCompanion(fn) {
  const descriptor = fn.resourceCompanion;
  if (!object(descriptor) || Object.keys(descriptor).length !== DESCRIPTOR_KEYS.length
      || !Object.keys(descriptor).every((key) => DESCRIPTOR_KEYS.includes(key))
      || descriptor.ownerParameter !== 'owner' || descriptor.companionParameter !== 'companion'
      || descriptor.byteLength !== 32 || descriptor.cleanup !== 'ofsn_resource_cleanup_v1'
      || fn.attributes?.authorizationRoute !== 'managed_r1'
      || fn.attributes?.async === true || fn.attributes?.deferred === true) return false;
  const params = fn.params ?? [];
  if (!direct(params.find((param) => param.name === descriptor.ownerParameter), 'bytes')) return false;
  const companion = params.find((param) => param.name === descriptor.companionParameter);
  const outs = params.filter((param) => param.direction === 'out');
  if (descriptor.resource === 'return') {
    return fn.returns?.type === 'FileHandleRef' && Object.keys(fn.returns).length === 1
      && fn.resource_result?.relation === 'independent' && fn.resource_result.dependencies?.length === 0
      && outs.length === 1 && companion === params.at(-1) && direct(companion, 'bytes', true);
  }
  return descriptor.resource === 'handle' && direct(params.find((param) => param.name === 'handle'), 'FileHandleRef')
    && direct(companion, 'bytes') && outs.length === 0 && fn.returns?.type !== 'FileHandleRef';
}

export function verifyResourceTransport(ir, failures) {
  for (const [serviceName, service] of Object.entries(ir.services ?? {})) {
    for (const [name, fn] of Object.entries(service.functions ?? {})) {
      const fail = (message) => failures.push(`[VIR-004] services.${serviceName}.functions.${name}: ${message}`);
      if (Object.hasOwn(fn, 'resourceCompanion') && (ir.irVersion !== '2.1' || ir.module !== 'filesystem_io'
          || ir.types?.FileHandleRef?.kind !== 'resource' || !validResourceCompanion(fn))) {
        fail('resourceCompanion 必须关联直接 owner bytes、旧 FileHandleRef 与固定32字节 companion');
      }
      const attributes = fn.attributes ?? {};
      if (Object.hasOwn(attributes, 'ownedRequest')) {
        const descriptor = attributes.ownedRequest;
        const param = fn.params?.find((candidate) => candidate.name === descriptor?.parameter);
        if (ir.irVersion !== '2.1' || attributes.authorizationRoute !== 'managed_r1'
            || !object(descriptor) || Object.keys(descriptor).length !== 1 || descriptor.parameter !== 'request'
            || param?.direction !== undefined || Object.keys(param?.type ?? {}).length !== 1
            || ir.types?.[param?.type?.type]?.kind !== 'struct') fail('ownedRequest 必须声明 managed 直接 request struct input');
      }
      if (Object.hasOwn(attributes, 'permissionDenied') && (ir.irVersion !== '2.1'
          || attributes.authorizationRoute !== 'managed_r1' || attributes.permissionDenied !== 'false'
          || fn.returns?.type !== 'bool' || Object.keys(fn.returns).length !== 1
          || fn.params?.some((param) => param.direction === 'out'))) fail('permissionDenied 只允许 managed bool 返回 false');
    }
  }
}
