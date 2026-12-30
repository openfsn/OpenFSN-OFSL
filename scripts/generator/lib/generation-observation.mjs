// v2 生成观察：只从已冻结 IDL 与实际 C ABI 渲染计划提取事实，绝不读取 migration target decisions。
import { permissionRequirements } from '../../compiler/lib/permission-metadata.mjs';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, relative, resolve, sep } from 'node:path';

import { repoRoot } from '../../lib/ofsl-contract-utils.mjs';
import { sha256OfCanonicalJson, sortKeysDeep } from '../../release/lib/release-utils.mjs';
import {
  assertContained,
  compareOrdinal,
  materializeGenerationObservations,
  OBSERVATION_ROOT,
  readGenerationObservationCorpus,
  sha256,
  withDigest,
} from './generation-observation-shards.mjs';

export { materializeGenerationObservations, readGenerationObservationCorpus };

const ARTIFACT_INDEX = `${OBSERVATION_ROOT}/generator-artifacts.json`;
const GENERATOR_ENTRY = 'scripts/generator/generate-from-idl.mjs';
const GENERATOR_ROOT = 'scripts/generator';
const ABI_RUNTIME_INPUT_PATHS = Object.freeze([
  'packages/ofsl-runtime/src/canonicalJson.ts',
]);
const ACTIVE_TEMPLATE_GROUPS = Object.freeze([
  'generator/templates/cpp_core',
  'generator/templates/ts_sdk',
  'generator/templates/cpp_sdk',
]);

export function isCAbiStageArtifact(plan = {}) {
  const path = plan.relativeOutputPath ?? plan.path ?? '';
  const template = plan.templatePath ?? plan.template ?? '';
  return (
    /^cpp[\\/]c_api[\\/]/.test(path)
    || /^dist[\\/]cpp[\\/].+_c_api(?:\.part-\d{3})?\.cpp$/.test(path)
    || /^dist[\\/]cpp[\\/][^\\/]+[\\/]ofsn_[a-z0-9_]+\.def$/.test(path)
  ) && (
    /^generator[\\/]templates[\\/]c_api[\\/][^\\/]+\.ejs$/.test(template)
    || /^generator[\\/]templates[\\/]cpp_core[\\/]c_api_glue\.ejs$/.test(template)
  );
}

export function listCAbiStageScopeViolations(artifactPlans = []) {
  return artifactPlans.map((plan, index) => ({
    index,
    path: plan.relativeOutputPath ?? plan.path ?? '',
    template: plan.templatePath ?? plan.template ?? '',
  })).filter((plan) => !isCAbiStageArtifact(plan));
}

export function buildGenerationObservation({ context, artifactPlans }) {
  const scopeViolations = listCAbiStageScopeViolations(artifactPlans);
  if (scopeViolations.length > 0) {
    throw new Error(`C ABI source observation 包含下游 projection：${formatCAbiStageScopeViolations(scopeViolations)}`);
  }
  const serviceName = Object.keys(context.idl.services ?? {})[0];
  const service = context.idl.services?.[serviceName] ?? { functions: {}, lifecycle: null };
  const cAbiByName = new Map((context.functions ?? []).map((fn) => [fn.name, fn.cAbi]));
  const logicalDeclarationBySource = new Map(Object.entries(service.functions ?? {}).map(([name, fn]) => [
    name,
    fn.publicOwner && fn.publicMethod ? `${fn.publicOwner}.${fn.publicMethod}` : null,
  ]));
  const resourceCreatorByType = resourceCreatorMap(context.idl.types ?? {}, logicalDeclarationBySource);
  const rows = [
    ...Object.entries(service.functions ?? {}).map(([name, fn]) => functionObservation({ context, serviceName, name, fn, cAbi: cAbiByName.get(name), logicalDeclarationBySource, resourceCreatorByType })),
    ...Object.entries(context.idl.types ?? {}).map(([name, type]) => typeObservation(context, name, type)),
    containerObservation(context, serviceName, service),
    ...(context.idl.contract?.globalSymbols ?? []).map((symbol) => globalObservation(context, symbol)),
  ].sort((left, right) => compareOrdinal(left.sourceRowId, right.sourceRowId));
  return withDigest({
    schemaVersion: 'ofsl-v2-generator-observation-1',
    scope: 'source-idl-and-rendered-c-abi-only',
    module: context.moduleName,
    idlPath: `ofsl/idl/${context.moduleName}/${context.moduleName}.json`,
    idlDigest: sha256(JSON.stringify(sortKeysDeep(context.idl))),
    cAbiArtifactDigest: sha256(JSON.stringify(artifactPlans
      .filter(isCAbiStageArtifact)
      .map((plan) => ({ path: plan.relativeOutputPath, sha256: sha256(plan.text ?? '') }))
      .sort((left, right) => compareOrdinal(left.path, right.path)))),
    generatorDigestMap: digestPathMap(collectGeneratorInputPaths()),
    templateDigestMap: digestPathMap([
      ...artifactPlans.filter(isCAbiStageArtifact).map((plan) => plan.templatePath),
      ...collectActiveTemplatePaths(),
    ]),
    rows,
  }, 'observationDigest');
}

function formatCAbiStageScopeViolations(violations) {
  return violations.map(({ index, path, template }) => `artifacts[${index}]{path=${path},template=${template}}`).join(', ');
}


export function materializeGenerationArtifactIndex(artifactPlans, {
  generationObservationIndex,
  root = repoRoot,
} = {}) {
  if (!generationObservationIndex?.generationRunId || !generationObservationIndex?.indexDigest) {
    throw new Error('generator artifact index requires the staged source observation index');
  }
  const modules = new Map();
  const templatePaths = [];
  for (const plan of artifactPlans) {
    if (!plan.moduleName) throw new Error(`generator artifact plan missing moduleName: ${plan.relativeOutputPath}`);
    // 目录由已验 IDL 直接投影，其原始字节随所属 unit 的 SDK 产物绑定，不伪造模板来源。
    if (plan.artifactKind === 'permission-catalog') {
      if (Object.hasOwn(plan, 'templatePath')
        || plan.relativeOutputPath !== `dist/metadata/permission-catalog/${plan.moduleName}.json`) {
        throw new Error(`权限目录 artifact plan 来源无效：${plan.relativeOutputPath}`);
      }
      const { contractUnits } = JSON.parse(plan.text);
      if (!Array.isArray(contractUnits) || contractUnits.length === 0
        || contractUnits.some((unit) => typeof unit !== 'string' || unit.length === 0)
        || new Set(contractUnits).size !== contractUnits.length) {
        throw new Error(`权限目录 artifact plan contractUnits 无效：${plan.relativeOutputPath}`);
      }
      for (const unit of contractUnits) {
        const entry = modules.get(unit) ?? { module: unit, cabi: [], sdk: [], wasm: [] };
        entry.sdk.push({ path: plan.relativeOutputPath, sha256: sha256(plan.text) });
        modules.set(unit, entry);
      }
      continue;
    }
    if (plan.artifactKind !== undefined) throw new Error(`未知 generator artifactKind：${plan.artifactKind}`);
    if (typeof plan.templatePath !== 'string' || plan.templatePath.length === 0) {
      throw new Error(`generator artifact plan 缺少 templatePath：${plan.relativeOutputPath}`);
    }
    templatePaths.push(plan.templatePath);
    const category = artifactCategory(plan.relativeOutputPath);
    if (!category) continue;
    const entry = modules.get(plan.moduleName) ?? { module: plan.moduleName, cabi: [], sdk: [], wasm: [] };
    entry[category].push({ path: plan.relativeOutputPath, sha256: sha256(plan.text ?? '') });
    modules.set(plan.moduleName, entry);
  }
  const ordered = [...modules.values()].map((entry) => ({
    module: entry.module,
    cabiDigest: sha256OfCanonicalJson(sortArtifactRows(entry.cabi)),
    sdkDigest: sha256OfCanonicalJson(sortArtifactRows(entry.sdk)),
    wasmDigest: sha256OfCanonicalJson(sortArtifactRows(entry.wasm)),
  })).sort((left, right) => compareOrdinal(left.module, right.module));
  const oldSurfaceNegative = artifactPlans
    .flatMap((plan) => oldSurfaceNegativeForPlan(plan))
    .sort((left, right) => compareOrdinal(left.path, right.path));
  const index = withDigest({
    schemaVersion: 'ofsl-v2-generator-artifact-index-1',
    scope: 'rendered-active-v2-artifact-digests',
    generationRunId: generationObservationIndex.generationRunId,
    sourceObservationIndexDigest: generationObservationIndex.indexDigest,
    modules: ordered,
    templateDigestMap: digestPathMap([
      ...templatePaths,
      ...collectActiveTemplatePaths(),
    ]),
    oldSurfaceNegative,
  }, 'indexDigest');
  const sortedIndex = sortKeysDeep(index);
  let text = `${JSON.stringify(sortedIndex, null, 2)}\n`;
  if (Buffer.byteLength(text, 'utf8') >= 40_000) {
    text = `${JSON.stringify(sortedIndex)}\n`;
  }
  // WHY：52+ active 模块全量渲染时自动生成的 generator-artifacts.json 紧凑摘要已自然超过 40 KB，
  // 属生成物报告（非人工维护源码），改以 256 KB 作为防异常膨胀护栏并保持 schemaVersion-1 同源。
  if (Buffer.byteLength(text, 'utf8') >= 262_144) throw new Error(`generator artifact index 超过 256K：${Buffer.byteLength(text, 'utf8')}`);
  writeFileSync(resolve(root, ARTIFACT_INDEX), text, 'utf8');
  return index;
}

function oldSurfaceNegativeForPlan(plan) {
  const moduleName = plan.moduleName;
  if (!moduleName || moduleName === 'foundation') return [];
  const headerPath = `cpp/c_api/ofsn_${moduleName}.h`;
  const wasmPath = `dist/wasm/${moduleName}/exports.cmake`;
  if (plan.relativeOutputPath !== headerPath && plan.relativeOutputPath !== wasmPath) return [];
  const legacyTokens = plan.relativeOutputPath === headerPath
    ? [`ofsn_${moduleName}_create`, `ofsn_${moduleName}_destroy`, `ofsn_${moduleName}_t`]
    : [`_ofsn_${moduleName}_create`, `_ofsn_${moduleName}_destroy`];
  const text = plan.text ?? '';
  return [{
    path: plan.relativeOutputPath,
    sha256: sha256(text),
    legacyTokens,
    absent: legacyTokens.every((token) => !containsLegacyToken(text, token)),
  }];
}

function containsLegacyToken(text, token) {
  return new RegExp(`\\b${escapeRegex(token)}\\b`).test(text);
}

function escapeRegex(value) {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
}

function artifactCategory(path) {
  if (/^cpp[\\/](?:c_api|runtime)[\\/]|^dist[\\/]cpp[\\/].+_c_api(?:\.part-\d{3})?\.cpp$|^dist[\\/]cpp[\\/][^\\/]+[\\/]ofsn_[a-z0-9_]+\.def$/.test(path)) return 'cabi';
  if (/^dist[\\/]wasm[\/]/.test(path)) return 'wasm';
  if (/^dist[\\/](?:ts|cpp_sdk)[\/]/.test(path)) return 'sdk';
  return null;
}

function sortArtifactRows(rows) {
  return [...rows].sort((left, right) => compareOrdinal(left.path, right.path));
}

function digestPathMap(paths) {
  const ordered = [...new Set(paths.map(normalizeRepoPath))].sort(compareOrdinal);
  return Object.fromEntries(ordered.map((path) => [path, sha256(readFileSync(resolve(repoRoot, path)))]));
}

function collectGeneratorInputPaths() {
  const generatorRoot = resolve(repoRoot, GENERATOR_ROOT);
  const pending = [resolve(repoRoot, GENERATOR_ENTRY)];
  const visited = new Set();
  while (pending.length > 0) {
    const absolutePath = pending.pop();
    assertContained(repoRoot, absolutePath);
    if (!isContained(generatorRoot, absolutePath) || visited.has(absolutePath)) continue;
    if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) {
      throw new Error(`Generator import 输入缺失：${normalizeRepoPath(relative(repoRoot, absolutePath))}`);
    }
    visited.add(absolutePath);
    const source = readFileSync(absolutePath, 'utf8');
    for (const specifier of collectModuleSpecifiers(source, absolutePath)) {
      if (!specifier.startsWith('.')) continue;
      const dependency = resolveLocalModule(dirname(absolutePath), specifier);
      assertContained(repoRoot, dependency);
      if (isContained(generatorRoot, dependency)) pending.push(dependency);
    }
  }
  return [
    ...[...visited].map((path) => normalizeRepoPath(relative(repoRoot, path))),
    ...ABI_RUNTIME_INPUT_PATHS,
  ].sort(compareOrdinal);
}

function collectModuleSpecifiers(source, sourcePath) {
  const specifiers = [];
  const staticImports = /(?:^|\n)\s*(?:import|export)\s+(?:[^;]*?\s+from\s+)?['"]([^'"]+)['"]\s*;?/g;
  const dynamicImports = /\bimport\s*\(([^)]*)\)/g;
  for (const match of source.matchAll(staticImports)) specifiers.push(match[1]);
  for (const match of source.matchAll(dynamicImports)) {
    const literal = match[1].trim().match(/^(['"])([^'"]+)\1$/);
    if (!literal) {
      throw new Error(`Generator 动态 import 必须使用静态字面量：${normalizeRepoPath(relative(repoRoot, sourcePath))}`);
    }
    specifiers.push(literal[2]);
  }
  return specifiers;
}

function resolveLocalModule(parent, specifier) {
  const candidate = resolve(parent, specifier);
  const candidates = extname(candidate)
    ? [candidate]
    : [candidate, `${candidate}.mjs`, `${candidate}.js`, `${candidate}.json`];
  const dependency = candidates.find((path) => existsSync(path) && statSync(path).isFile());
  if (!dependency) throw new Error(`Generator 相对 import 无法解析：${normalizeRepoPath(relative(repoRoot, candidate))}`);
  return dependency;
}

function collectActiveTemplatePaths() {
  return ACTIVE_TEMPLATE_GROUPS.flatMap(listFilesRecursively).sort(compareOrdinal);
}

function listFilesRecursively(repoDirectory) {
  const absoluteDirectory = resolve(repoRoot, repoDirectory);
  assertContained(repoRoot, absoluteDirectory);
  if (!existsSync(absoluteDirectory) || !statSync(absoluteDirectory).isDirectory()) {
    throw new Error(`active template group 缺失：${normalizeRepoPath(repoDirectory)}`);
  }
  return readdirSync(absoluteDirectory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = resolve(absoluteDirectory, entry.name);
    assertContained(repoRoot, absolutePath);
    if (entry.isDirectory()) return listFilesRecursively(normalizeRepoPath(relative(repoRoot, absolutePath)));
    if (!entry.isFile()) throw new Error(`active template group 包含非文件条目：${normalizeRepoPath(relative(repoRoot, absolutePath))}`);
    return [normalizeRepoPath(relative(repoRoot, absolutePath))];
  });
}

function isContained(root, path) {
  const relation = relative(resolve(root), resolve(path));
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`));
}

function normalizeRepoPath(path) {
  return String(path).split(sep).join('/');
}

function functionObservation({ context, serviceName, name, fn, cAbi, logicalDeclarationBySource, resourceCreatorByType }) {
  const isDelete = fn.action === 'delete';
  const owner = fn.publicOwner ?? null;
  const method = fn.publicMethod ?? null;
  const typeAliases = collectTypeAliases(context.idl.types ?? {}, context.idl.services ?? {}, fn);
  return {
    sourceRowId: `${context.moduleName}:method:${serviceName}.${name}`,
    kind: 'method',
    sourceDeclarationId: name,
    targetDeclarationId: owner && method ? `${owner}.${method}` : null,
    action: fn.action ?? null,
    exposure: fn.exposure ?? null,
    publicOwner: owner,
    publicSubject: fn.publicSubject ?? null,
    publicVerb: fn.publicVerb ?? null,
    publicMethod: method,
    generatedCoreAnchor: isDelete ? null : (fn.generatedCoreAnchor ?? null),
    threadSafe: fn.attributes?.thread_safe ?? null,
    requires: permissionRequirements(fn.attributes, context.idl.idlVersion) ?? [],
    inputs: (fn.params ?? []).map((param) => projectParamOwnership(param, fn, context.idl.types ?? {})),
    output: projectResultOwnership(fn.returns ?? null, context.idl.types ?? {}),
    resourceResult: projectResourceResult(fn.resource_result, fn.params ?? [], logicalDeclarationBySource, resourceCreatorByType),
    directResourceTypes: directResourceTypes(fn, context.idl.types ?? {}),
    cHeader: cAbi ? `ofsn_${context.moduleName}.h` : null,
    cSymbol: cAbi?.cName ?? null,
    cSignature: cAbi ? sourceSignature(cAbi, fn) : null,
    cAbiSignatureText: cAbi?.signature ?? null,
    requiresContext: cAbi?.requiresAuth === true,
    cppNamespace: owner ? `openfsn::${owner.split('.').slice(0, -1).join('::')}` : null,
    cppClass: owner?.split('.').at(-1) ?? null,
    cppMethod: method === 'dispose' && fn.publicVerb === 'destroy' ? `~${owner?.split('.').at(-1)}` : method,
    tsExport: owner?.split('.').at(-1) ?? null,
    wasmExport: cAbi?.cName ?? null,
    packageExport: owner ? owner.split('.').join('/') : null,
    typeAliases,
    deletedPublicAbsent: isDelete,
  };
}

function collectTypeAliases(types, services, fn) {
  const used = new Set();
  for (const value of [...(fn.params ?? []).map((param) => param.type), fn.returns]) collectTypeNames(value, used);
  const aliases = {};
  for (const name of [...used].sort(compareOrdinal)) {
    const definition = types[name];
    if (!definition) continue;
    const candidates = new Set([name]);
    if (typeof definition.publicOwner === 'string') {
      candidates.add(definition.publicOwner);
      candidates.add(legacyTypeReferenceName(definition.publicOwner));
    }
    if (definition.kind === 'resource') {
      const create = findLifecycleFunction(services, definition.lifecycle?.create);
      if (typeof create?.publicOwner === 'string') candidates.add(create.publicOwner);
    }
    aliases[name] = [...candidates].sort(compareOrdinal);
  }
  return aliases;
}

function legacyTypeReferenceName(owner) {
  const parts = owner.split('.');
  if (parts.length < 3) return owner;
  return [parts[0], ...parts.slice(1, -1).map(toPascalSegment), parts.at(-1)].join('.');
}

function toPascalSegment(value) {
  return value.split('_').map((part) => part.length === 0 ? part : `${part[0].toUpperCase()}${part.slice(1)}`).join('_');
}

function collectTypeNames(typeRef, names) {
  if (!typeRef || typeof typeRef !== 'object') return;
  if (typeof typeRef.type === 'string') names.add(typeRef.type);
  collectTypeNames(typeRef.items, names);
  collectTypeNames(typeRef.item, names);
  collectTypeNames(typeRef.value, names);
}

function findLifecycleFunction(services, functionName) {
  for (const service of Object.values(services)) {
    const fn = service?.functions?.[functionName];
    if (fn) return fn;
  }
  return null;
}

function projectParamOwnership(param, fn, types) {
  const projected = { ...param, type: param.type ? { ...param.type } : param.type };
  if (projected.ownership === undefined && isDirectResource(projected.type, types)) {
    projected.ownership = fn.publicVerb === 'destroy' ? 'transfer' : 'borrow';
  }
  return projected;
}

function projectResultOwnership(result, types) {
  if (!result || typeof result !== 'object') return result;
  const projected = { ...result };
  if (projected.ownership === undefined && isDirectResource(projected, types)) projected.ownership = 'caller';
  return projected;
}

function isDirectResource(typeRef, types) {
  return typeof typeRef?.type === 'string' && types[typeRef.type]?.kind === 'resource';
}

function projectResourceResult(resourceResult, params, logicalDeclarationBySource, resourceCreatorByType) {
  if (!resourceResult) return null;
  const typeByParam = new Map(params.map((param) => [param.name, param.type?.type]));
  return {
    ...resourceResult,
    dependencies: (resourceResult.dependencies ?? []).map((name) => (
      logicalDeclarationBySource.get(name)
      ?? resourceCreatorByType.get(typeByParam.get(name))
      ?? name
    )),
  };
}

function resourceCreatorMap(types, logicalDeclarationBySource) {
  const result = new Map();
  for (const [name, definition] of Object.entries(types)) {
    if (definition?.kind !== 'resource') continue;
    const creator = logicalDeclarationBySource.get(definition.lifecycle?.create);
    if (creator) result.set(name, creator);
  }
  return result;
}

function directResourceTypes(fn, types) {
  const names = new Set();
  for (const param of fn.params ?? []) collectDirectResourceTypeName(param.type, types, names);
  collectDirectResourceTypeName(fn.returns, types, names);
  return [...names].sort(compareOrdinal);
}

function collectDirectResourceTypeName(typeRef, types, names) {
  if (typeof typeRef?.type === 'string' && types[typeRef.type]?.kind === 'resource') names.add(typeRef.type);
}

function typeObservation(context, name, type) {
  return {
    sourceRowId: `${context.moduleName}:type:${name}`,
    kind: 'type',
    sourceDeclarationId: name,
    targetDeclarationId: type.publicOwner ?? name,
    action: type.action ?? null,
    exposure: type.exposure ?? null,
    publicOwner: type.publicOwner ?? null,
    publicSubject: null,
    publicVerb: null,
    publicMethod: null,
    generatedCoreAnchor: null,
    threadSafe: type.threadSafe ?? null,
    resourceCapability: type.resourceCapability ?? null,
    requires: [],
    inputs: null,
    output: null,
    resourceResult: null,
    cHeader: null,
    cSymbol: null,
    cSignature: null,
    cAbiSignatureText: null,
    requiresContext: false,
    cppNamespace: type.publicOwner ? `openfsn::${type.publicOwner.split('.').slice(0, -1).join('::')}` : null,
    cppClass: type.publicOwner?.split('.').at(-1) ?? null,
    cppMethod: null,
    tsExport: type.publicOwner?.split('.').at(-1) ?? null,
    wasmExport: null,
    packageExport: type.publicOwner ? type.publicOwner.split('.').join('/') : null,
    deletedPublicAbsent: false,
  };
}

function containerObservation(context, serviceName, service) {
  return {
    sourceRowId: `${context.moduleName}:container:${serviceName}`,
    kind: 'container',
    sourceDeclarationId: serviceName,
    targetDeclarationId: serviceName,
    action: 'retain',
    exposure: 'internal',
    publicOwner: null,
    publicSubject: null,
    publicVerb: null,
    publicMethod: null,
    generatedCoreAnchor: null,
    threadSafe: null,
    requires: [],
    inputs: null,
    output: null,
    resourceResult: null,
    cHeader: null,
    cSymbol: null,
    cSignature: null,
    cAbiSignatureText: null,
    requiresContext: false,
    cppNamespace: null,
    cppClass: null,
    cppMethod: null,
    tsExport: null,
    wasmExport: null,
    packageExport: null,
    lifecycle: service.lifecycle ?? null,
    deletedPublicAbsent: false,
  };
}

function globalObservation(context, symbol) {
  const metadata = symbol.v2 ?? {};
  const owner = metadata.publicOwner ?? null;
  const method = metadata.publicMethod ?? null;
  const cSymbol = metadata.cSymbol ?? null;
  return {
    sourceRowId: `${context.moduleName}:global:${symbol.name}`,
    kind: 'global',
    sourceDeclarationId: symbol.name,
    // Foundation global 没有 SDK method 时保留 physical source row 映射，避免多个 status/ABI symbol 伪合并为同一 owner。
    targetDeclarationId: owner && method ? `${owner}.${method}` : null,
    action: metadata.action ?? null,
    exposure: metadata.exposure ?? null,
    publicOwner: owner,
    publicSubject: metadata.publicSubject ?? null,
    publicVerb: metadata.publicVerb ?? null,
    publicMethod: method,
    generatedCoreAnchor: null,
    threadSafe: metadata.threadSafe ?? null,
    requires: [],
    inputs: symbol.params ?? [],
    output: symbol.result ?? null,
    resourceResult: null,
    cHeader: cSymbol ? `ofsn_${symbol.header}.h` : null,
    cSymbol,
    cSignature: cSymbol ? foundationSignature(symbol, cSymbol) : null,
    cAbiSignatureText: cSymbol ? foundationSignature(symbol, cSymbol) : null,
    requiresContext: false,
    cppNamespace: owner && method ? `openfsn::${owner.split('.').slice(0, -1).join('::')}` : null,
    cppClass: owner && method ? owner.split('.').at(-1) : null,
    cppMethod: method,
    tsExport: owner && method ? owner.split('.').at(-1) : null,
    wasmExport: cSymbol,
    packageExport: owner && method ? owner.split('.').join('/') : null,
    deletedPublicAbsent: false,
  };
}

function sourceSignature(cAbi, fn) {
  return {
    parameters: fn.params ?? [],
    result: fn.returns ?? null,
    requiresContext: cAbi.requiresAuth === true,
    return: 'ofsn_status_t',
  };
}

function foundationSignature(symbol, cSymbol) {
  const cType = (value) => {
    if (value?.type === 'pointer') return `${value.pointee === 'uint8' ? 'uint8_t' : 'void'}*`;
    return ({ status: 'ofsn_status_t', cstring: 'const char*', uint64: 'uint64_t', uint32: 'uint32_t', int32: 'int32_t', version: 'ofsn_version_t', capability: 'ofsn_capability_t' })[value?.type] ?? 'void';
  };
  const params = (symbol.params ?? []).map((param) => `${cType(param)}${param.type !== 'pointer' && param.ownership === 'borrow' ? '*' : ''} ${toSnake(param.name)}`).join(', ') || 'void';
  return `${cType(symbol.result)} ${cSymbol}(${params})`;
}

function toSnake(value) {
  return String(value).replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toLowerCase();
}
