// @aiep ofsl-runtime-authorization-system-development-plan#feature/catalog
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { canonicalizeIr } from '../../compiler/lib/canonicalize-ir.mjs';
import { assertPermissionUnicode, byteOrder } from '../../compiler/lib/permission-metadata.mjs';
import { readJson, validateJsonAgainstSchema } from '../../lib/ofsl-contract-utils.mjs';
import { listActiveModuleNames, listActiveProfileNames, loadModulesRegistry } from '../load-sdk-targets.mjs';
import { resolveGeneratorOutputPath } from './output-path.mjs';
import { resolveOfslOutputLayoutBinding } from '../../lib/ofsl-output-layout.mjs';
import { resolveNativeArtifactTarget } from '../../native/native-artifact-specs.mjs';
import { repoRoot } from '../../lib/ofsl-contract-utils.mjs';
import { resolve } from 'node:path';
import { assertOwnedPath } from '../../fs/assert-owned-path.mjs';

export function assertDatabaseWebValidationBinding({ generatedRoot, moduleNames, sourceRoot = repoRoot } = {}) {
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot, environment: process.env });
  if (layout.paths.mode !== 'development' || layout.paths.outputTarget !== 'web' || layout.paths.candidateId != null
      || !Array.isArray(moduleNames) || moduleNames.length !== 1 || moduleNames[0] !== 'database'
      || typeof generatedRoot !== 'string' || resolve(generatedRoot) !== resolve(layout.paths.generated)) {
    throw new Error('Database Web validation 目录必须绑定 database/development/web 独立输出');
  }
  assertOwnedPath({ baseRoot: resolve(sourceRoot, 'temp'), target: layout.paths.outputBaseRoot,
    label: 'Database Web validation output root' });
  const lockPath = resolve(layout.paths.outputBaseRoot, '.ofsl-database-web-validation-write');
  if (!existsSync(lockPath) || !lstatSync(lockPath).isFile() || lstatSync(lockPath).isSymbolicLink()
      || readFileSync(lockPath, 'utf8') !== 'database-web-validation\n') {
    throw new Error('Database Web validation 必须持有有效的独占输出根锁');
  }
  return layout;
}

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

const registerCatalogDefinition = (definitions, unit, definition) => {
  const existing = definitions.get(definition.id);
  if (existing && existing.unit !== unit) {
    const sharedFilesystemDomain = definition.id.startsWith('filesystem.')
      && FILESYSTEM_DOMAIN_UNITS.has(existing.unit)
      && FILESYSTEM_DOMAIN_UNITS.has(unit)
      && existing.kind === definition.kind
      && existing.proofKind === definition.proofKind;
    const sharedHardwareDomain = definition.id.startsWith('hardware.')
      && HARDWARE_DOMAIN_UNITS.has(existing.unit)
      && HARDWARE_DOMAIN_UNITS.has(unit)
      && existing.kind === definition.kind
      && existing.proofKind === definition.proofKind;
    const sharedAppDomain = definition.id.startsWith('app.')
      && APP_DOMAIN_UNITS.has(existing.unit)
      && APP_DOMAIN_UNITS.has(unit)
      && existing.kind === definition.kind
      && existing.proofKind === definition.proofKind;
    const sharedSecretDomain = definition.id.startsWith('secret.')
      && SECRET_DOMAIN_UNITS.has(existing.unit)
      && SECRET_DOMAIN_UNITS.has(unit)
      && existing.kind === definition.kind
      && existing.proofKind === definition.proofKind;
    if (!sharedFilesystemDomain && !sharedHardwareDomain && !sharedAppDomain && !sharedSecretDomain) {
      throw new Error(`目录跨 unit 重复权限：${definition.id}`);
    }
    return;
  }
  definitions.set(definition.id, { ...definition, unit });
};

export function buildPermissionCatalog(contexts) {
  if (!Array.isArray(contexts) || contexts.length === 0) throw new Error('目录必须包含至少一个契约单元');
  const contractUnits = [];
  const definitions = new Map();
  const operations = [];
  const operationKeys = new Set();
  const orderedContexts = [...contexts].sort((a, b) => byteOrder(a.idl?.module ?? '', b.idl?.module ?? ''));
  for (const context of orderedContexts) {
    const idl = context.idl;
    if (idl?.idlVersion !== '2.1.0') throw new Error('权限目录只接受已验 IDL 2.1.0');
    const unit = idl.module;
    if (contractUnits.includes(unit)) throw new Error(`目录重复 unit：${unit}`);
    contractUnits.push(unit);
    const declared = new Map();
    for (const definition of idl.permissionDefinitions) {
      if (declared.has(definition.id)) throw new Error(`目录重复权限 ID：${definition.id}`);
      declared.set(definition.id, definition);
      registerCatalogDefinition(definitions, unit, definition);
    }
    for (const [service, declaration] of Object.entries(idl.services)) {
      for (const [method, fn] of Object.entries(declaration.functions)) {
        if (fn.action === 'delete' || typeof fn.cSymbol !== 'string') continue;
        const key = `${unit}:${fn.cSymbol}`;
        if (operationKeys.has(key)) throw new Error(`目录重复 operation：${key}`);
        operationKeys.add(key);
        const requires = structuredClone(fn.attributes.requires);
        requires.all.sort(byteOrder);
        if (requires.select) {
          requires.select.cases.sort((a, b) => byteOrder(a.value, b.value));
          for (const entry of requires.select.cases) entry.all.sort(byteOrder);
        }
        const ids = [...requires.all, ...(requires.select?.cases ?? []).flatMap((entry) => entry.all)];
        for (const id of ids) {
          const definition = declared.get(id);
          if (!definition) throw new Error(`目录引用未知权限：${id}`);
          registerCatalogDefinition(definitions, unit, definition);
        }
        const projected = context.functions?.find((candidate) => candidate.name === method)?.cAbi;
        if (!projected || ![0, null].includes(projected.contextParameterIndex)) throw new Error(`目录缺 canonical Context 位置：${key}`);
        operations.push({ unit, service, method, cSymbol: fn.cSymbol,
          authorizationRoute: fn.attributes.authorizationRoute, requires,
          contextParameterIndex: projected.contextParameterIndex });
      }
    }
  }
  const body = {
    schema: 'ofsl.permission-catalog@1', schemaVersion: '1',
    contractUnits: contractUnits.sort(byteOrder),
    definitions: [...definitions.values()].sort((a, b) => byteOrder(a.id, b.id)),
    operations: operations.sort((a, b) => byteOrder(a.unit, b.unit) || byteOrder(a.cSymbol, b.cSymbol)),
  };
  assertPermissionUnicode(body);
  const canonical = canonicalizeIr(body);
  const compatibilityId = createHash('sha256').update(`${JSON.stringify(canonical)}\n`, 'utf8').digest('hex');
  const catalog = canonicalizeIr({ ...body, compatibilityId });
  const failures = validateJsonAgainstSchema(catalog, readJson('ofsl/schema/permission-catalog.v1.schema.json'));
  if (failures.length) throw new Error(`权限目录结构无效：${failures.join('\n')}`);
  return catalog;
}

export function planPermissionCatalogs(preparedJobs, cli, failures) {
  const moduleContexts = preparedJobs.filter((job) => job.deliveryProfile !== 'test_fixture').map((job) => job.emitContext);
  const formats = new Set(moduleContexts.map((context) => context.idl.idlVersion));
  if (formats.size > 1) { failures.push('一次 composition 禁止混合旧新 IDL 格式'); return []; }
  if (!formats.has('2.1.0')) return [];
  const activeUnits = new Set(listActiveModuleNames(failures));
  if (process.env.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE === 'database-native-validation') {
    const layout = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot, environment: process.env });
    if (layout.paths.mode !== 'release' || !layout.paths.candidateId
        || layout.paths.outputTarget !== resolveNativeArtifactTarget().outputTarget
        || resolve(cli.generatedRoot) !== resolve(layout.paths.generated)
        || !moduleContexts.some((c) => c.moduleName === 'database')) {
      failures.push('database 验证目录必须绑定 Native 独立候选'); return [];
    }
    activeUnits.add('database');
  } else if (process.env.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE === 'database-web-validation') {
    try {
      assertDatabaseWebValidationBinding({ generatedRoot: cli.generatedRoot,
        moduleNames: moduleContexts.map((context) => context.moduleName) });
      activeUnits.add('database');
    } catch (error) { failures.push(error.message); return []; }
  }
  const contexts = new Map(moduleContexts.filter((context) => activeUnits.has(context.moduleName)).map((context) => [context.moduleName, context]));
  const catalogByName = new Map();
  try {
    for (const [name, context] of contexts) catalogByName.set(name, buildPermissionCatalog([context]));
    const registry = loadModulesRegistry();
    for (const name of listActiveProfileNames()) {
      const units = registry.sdkCompositions?.[name]?.contractUnits ?? [name];
      if (!units.every((unit) => contexts.has(unit))) continue;
      const catalog = buildPermissionCatalog(units.map((unit) => contexts.get(unit)));
      const catalogKey = units.length > 1 && Object.hasOwn(registry.modules ?? {}, name)
        ? `composition-${name}`
        : name;
      if (catalogByName.has(catalogKey) && JSON.stringify(catalogByName.get(catalogKey)) !== JSON.stringify(catalog)) {
        throw new Error(`同名 unit/profile 目录不一致：${catalogKey}`);
      }
      catalogByName.set(catalogKey, catalog);
    }
    return [...catalogByName].sort(([a], [b]) => byteOrder(a, b)).map(([name, catalog]) => {
      const relativeOutputPath = `dist/metadata/permission-catalog/${name}.json`;
      return { artifactKind: 'permission-catalog', relativeOutputPath, outputPath: resolveGeneratorOutputPath(cli.outputRoot, relativeOutputPath, cli.generatedRoot),
        text: `${JSON.stringify(catalog)}\n`, moduleName: name, isV2: true, deliveryProfile: 'module' };
    });
  } catch (error) { failures.push(error.message); return []; }
}
