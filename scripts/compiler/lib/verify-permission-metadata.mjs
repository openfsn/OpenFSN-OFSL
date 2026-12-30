// @aiep ofsl-runtime-authorization-system-development-plan#feature/catalog
import { PERMISSION_PROOF_KIND, assertPermissionUnicode, byteOrder } from './permission-metadata.mjs';
import { getPermissionPolicy, isPermissionAllowed } from './build-semantic-model.mjs';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const keysOnly = (value, keys) => isObject(value) && Object.keys(value).every((key) => keys.includes(key));
const sorted = (values) => Array.isArray(values) && values.every((value, index) => typeof value === 'string'
  && (index === 0 || byteOrder(values[index - 1], value) < 0));

const FILESYSTEM_DOMAIN_UNITS = new Set([
  'filesystem_io',
  'filesystem_meta',
  'filesystem_watch',
  'filesystem_lock',
  'filesystem_acl',
]);

const HARDWARE_DOMAIN_UNITS = new Set([
  'hardware',
  'hardware_attestation',
  'hardware_peripherals',
]);

const APP_DOMAIN_UNITS = new Set([
  'app_lifecycle',
  'app_connectivity',
  'app_permissions',
  'app_deeplink',
]);

const SECRET_DOMAIN_UNITS = new Set([
  'device_biometrics',
  'hardware_keystore',
]);

const samePermissionDefinition = (left, right) => left?.id === right?.id
  && left?.kind === right?.kind
  && left?.proofKind === right?.proofKind;

export function verifyPermissionMetadata(ir, failures, verificationContext) {
  const fail = (message) => failures.push(`[VIR-023] ${ir.module}: ${message}`);
  try { assertPermissionUnicode(ir.permissionDefinitions); } catch (error) { fail(error.message); }
  const definitions = new Map();
  const functions = Object.values(ir.services ?? {}).flatMap((service) => Object.entries(service.functions ?? {}));
  const shared = verificationContext ? (verificationContext.permissionIds ??= new Map()) : new Map();
  if (!Array.isArray(ir.permissionDefinitions)) { fail('permissionDefinitions 必须是数组'); return; }
  for (const definition of ir.permissionDefinitions) {
    if (!keysOnly(definition, ['id', 'kind', 'proofKind']) || typeof definition.id !== 'string') {
      fail('权限定义包含未知字段或无效 ID'); continue;
    }
    const { id, kind, proofKind } = definition;
    const sharedEntry = shared.get(id);
    const sharedFilesystemDomain = Boolean(
      sharedEntry
      && id.startsWith('filesystem.')
      && FILESYSTEM_DOMAIN_UNITS.has(ir.module)
      && FILESYSTEM_DOMAIN_UNITS.has(sharedEntry.ir?.module)
      && samePermissionDefinition(sharedEntry.definition, definition),
    );
    const sharedHardwareDomain = Boolean(
      sharedEntry
      && id.startsWith('hardware.')
      && HARDWARE_DOMAIN_UNITS.has(ir.module)
      && HARDWARE_DOMAIN_UNITS.has(sharedEntry.ir?.module)
      && samePermissionDefinition(sharedEntry.definition, definition),
    );
    const sharedAppDomain = Boolean(
      sharedEntry
      && id.startsWith('app.')
      && APP_DOMAIN_UNITS.has(ir.module)
      && APP_DOMAIN_UNITS.has(sharedEntry.ir?.module)
      && samePermissionDefinition(sharedEntry.definition, definition),
    );
    const sharedSecretDomain = Boolean(
      sharedEntry
      && id.startsWith('secret.')
      && SECRET_DOMAIN_UNITS.has(ir.module)
      && SECRET_DOMAIN_UNITS.has(sharedEntry.ir?.module)
      && samePermissionDefinition(sharedEntry.definition, definition),
    );
    if (definitions.has(id) || (sharedEntry && sharedEntry.ir !== ir
      && !sharedFilesystemDomain && !sharedHardwareDomain && !sharedAppDomain && !sharedSecretDomain)) {
      fail(`重复权限 ID：${id}`);
    }
    definitions.set(id, definition);
    if (!sharedEntry) shared.set(id, { ir, definition });
    if (!['assignable_action', 'verification_condition'].includes(kind)) fail(`非法权限分类：${kind}`);
    if (kind === 'assignable_action' && Object.hasOwn(definition, 'proofKind')) fail(`action 禁止 proofKind：${id}`);
    if (kind === 'verification_condition' && proofKind !== PERMISSION_PROOF_KIND) fail(`condition proofKind 非法：${id}`);
    if (!/^(?:[a-z][a-z0-9_]{0,63}\.)+[a-z][a-z0-9_]{0,63}$/.test(id)
      || !functions.some(([name, fn]) => isPermissionAllowed(id, getPermissionPolicy(ir.module, name, fn.publicVerb)))) {
      fail(`跨 unit 或非 canonical 权限定义：${id}`);
    }
  }
  for (const [name, fn] of functions) {
    const attributes = fn.attributes ?? {};
    const route = attributes.authorizationRoute;
    if (!['legacy_literal', 'managed_r1'].includes(route)) fail(`${name} 未知或缺失 authorizationRoute`);
    const requires = attributes.requires;
    if (!keysOnly(requires, ['all', 'select']) || !sorted(requires.all)) {
      fail(`${name} requires 必须是含排序无重复 all 的唯一对象`); continue;
    }
    const requirements = [...requires.all];
    if (Object.hasOwn(requires, 'select')) {
      if (attributes.async === true)
        fail(`${name} 普通异步边界暂不支持 select`);
      const select = requires.select;
      const request = fn.params?.find((parameter) => parameter.name === 'request');
      const requestType = ir.types?.[request?.type?.type];
      const modeField = requestType?.fields?.find((field) => field.name === 'mode');
      const validCases = Array.isArray(select?.cases)
        && (select.cases.length === 2 || select.cases.length === 3)
        && select.cases.every((entry) => keysOnly(entry, ['value', 'all']) && sorted(entry.all))
        && ['r', 'w'].every((value) => select.cases.filter((entry) => entry.value === value).length === 1)
        && select.cases.every((entry) => ['r', 'w', 'wx'].includes(entry.value)
          && select.cases.filter((candidate) => candidate.value === entry.value).length === 1
          && entry.all.length === 1
          && entry.all[0] === (entry.value === 'r' ? 'filesystem.read' : 'filesystem.write'));
      if (!keysOnly(select, ['parameter', 'field', 'cases']) || select.parameter !== 'request' || select.field !== 'mode'
        || !validCases || ir.module !== 'filesystem_io' || route !== 'managed_r1' || fn.publicVerb !== 'open'
        || requestType?.kind !== 'struct' || Object.keys(request?.type ?? {}).length !== 1
        || request?.direction !== undefined || request?.type?.type === 'OpenFileRequest' || fn.cSymbol === 'ofsn_file_open'
        || modeField?.type?.type !== 'string' || Object.keys(modeField.type).length !== 1
        || !requires.all.includes('filesystem.grant_valid')) {
        fail(`${name} 非法 selector；只允许新 managed 文件 open 的 request.mode r/w/wx`);
      }
      for (const entry of select?.cases ?? []) if (Array.isArray(entry?.all)) requirements.push(...entry.all);
    }
    for (const id of requirements) {
      if (!definitions.has(id)) fail(`${name} 未定义权限：${id}`);
      if (!isPermissionAllowed(id, getPermissionPolicy(ir.module, name, fn.publicVerb))) fail(`${name} 跨 unit 权限：${id}`);
    }
  }
}
