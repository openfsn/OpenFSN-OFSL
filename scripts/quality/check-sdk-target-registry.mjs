#!/usr/bin/env node
// SDK 目标注册表闭合门禁：校验 sdk-targets / modules 与 map、adapter、build、manifest、pack 一致。
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertNoFailures,
  deepEqual,
  readJson,
  repoRoot,
} from '../lib/ofsl-contract-utils.mjs';
import {
  findTargetById,
  findTargetByMatrixAdapter,
  loadIdlcSchemaMap,
  loadModulesRegistry,
  loadSdkTargetsRegistry,
} from '../generator/load-sdk-targets.mjs';
import { buildAdapterLoaders } from '../../tests/framework/adapters/registry.mjs';
import { tsPackage } from '../sdk/sdk-packages.mjs';

const failures = [];
const sdkTargets = loadSdkTargetsRegistry();
const modules = loadModulesRegistry();
const schemaMap = loadIdlcSchemaMap();
const mapByPath = new Map((schemaMap.templates ?? []).map((entry) => [entry.path, entry]));
const targetById = new Map((sdkTargets.targets ?? []).map((target) => [target.id, target]));
const adapterLoaders = buildAdapterLoaders();

assertNoReadsFields(sdkTargets, 'sdk-targets.json');

for (const [groupName, templatePaths] of Object.entries(sdkTargets.templateGroups ?? {})) {
  for (const templatePath of templatePaths) {
    if (!mapByPath.has(templatePath)) {
      failures.push(`${templatePath}: listed in templateGroups.${groupName} but missing from idlc-schema-map.json`);
    }
    if (!existsSync(resolve(repoRoot, templatePath))) {
      failures.push(`${templatePath}: listed in templateGroups.${groupName} but file does not exist`);
    }
  }
}

for (const groupName of sdkTargets.alwaysEmitTemplateGroups ?? []) {
  if (!(groupName in (sdkTargets.templateGroups ?? {}))) {
    failures.push(`alwaysEmitTemplateGroups.${groupName}: missing templateGroups entry`);
  }
}

for (const target of sdkTargets.targets ?? []) {
  if (target.supportStatus !== 'active') {
    failures.push(`targets.${target.id}: supportStatus must be active`);
  }
  if (!(target.templateGroup in (sdkTargets.templateGroups ?? {}))) {
    failures.push(`targets.${target.id}: templateGroup ${target.templateGroup} is undefined`);
  }
}

for (const [moduleName, profile] of Object.entries(modules.modules ?? {})) {
  for (const targetId of profile.sdkTargets ?? []) {
    if (!targetById.has(targetId)) {
      failures.push(`modules.${moduleName}.sdkTargets.${targetId}: unknown sdk-target id`);
    } else if (targetById.get(targetId).supportStatus !== 'active') {
      failures.push(`modules.${moduleName}.sdkTargets.${targetId}: frozen target cannot enter the default module profile`);
    }
  }

  for (const adapterId of [...(profile.matrix?.tier1 ?? []), ...(profile.matrix?.tier2 ?? [])]) {
    if (!resolveMatrixAdapter(adapterId, moduleName)) {
      failures.push(`modules.${moduleName}.matrix: adapter ${adapterId} cannot be resolved to a target`);
    }
    const matrixTarget = resolveMatrixAdapter(adapterId, moduleName);
    if (matrixTarget?.supportStatus !== 'active') {
      failures.push(`modules.${moduleName}.matrix: frozen adapter ${adapterId} cannot enter the default matrix`);
    }
    if (!(adapterId in adapterLoaders)) {
      failures.push(`modules.${moduleName}.matrix: adapter ${adapterId} not registered in adapters/registry.mjs`);
    }
  }

  for (const targetId of profile.sdkTargets ?? []) {
    const target = targetById.get(targetId);
    if (!target) {
      continue;
    }
    for (const requirement of target.buildRequires ?? []) {
      if (requirement === 'wasm' && !profile.build?.wasm) {
        failures.push(`modules.${moduleName}: target ${targetId} requires wasm build script`);
      }
      if (requirement === 'native' && !profile.build?.native) {
        failures.push(`modules.${moduleName}: target ${targetId} requires native build script`);
      }
    }
    if (profile.build?.wasm && !existsSync(resolve(repoRoot, profile.build.wasm))) {
      failures.push(`modules.${moduleName}.build.wasm: script does not exist (${profile.build.wasm})`);
    }
    if (profile.build?.native && !existsSync(resolve(repoRoot, profile.build.native))) {
      failures.push(`modules.${moduleName}.build.native: script does not exist (${profile.build.native})`);
    }
    checkPackSupport(moduleName, target);
    checkMatrixAdapterFile(target);
  }

  checkManifestConsistency(moduleName, profile);
}

for (const [compositionName, profile] of Object.entries(modules.sdkCompositions ?? {})) {
  for (const targetId of profile.sdkTargets ?? []) {
    if (targetById.get(targetId)?.supportStatus !== 'active') {
      failures.push(`sdkCompositions.${compositionName}.sdkTargets.${targetId}: only active targets are allowed`);
    }
  }
  for (const adapterId of [...(profile.matrix?.tier1 ?? []), ...(profile.matrix?.tier2 ?? [])]) {
    if (resolveMatrixAdapter(adapterId, compositionName)?.supportStatus !== 'active') {
      failures.push(`sdkCompositions.${compositionName}.matrix: only active adapters are allowed (${adapterId})`);
    }
  }
}

assertNoFailures(failures, `checked sdk-target registry for ${Object.keys(modules.modules ?? {}).length} module(s)`);

function resolveMatrixAdapter(adapterId, moduleName) {
  if (adapterId === 'wasm') {
    return findTargetByMatrixAdapter(sdkTargets, adapterId) ?? findTargetById(sdkTargets, adapterId);
  }
  const target = findTargetByMatrixAdapter(sdkTargets, adapterId);
  if (target) {
    return target;
  }
  return findTargetById(sdkTargets, adapterId);
}

function checkMatrixAdapterFile(target) {
  if (!target.matrixAdapter) {
    return;
  }
  const adapterPath = `tests/framework/adapters/${target.matrixAdapter}.mjs`;
  if (existsSync(resolve(repoRoot, adapterPath))) {
    return;
  }
  if (target.matrixInvoke) {
    return;
  }
  failures.push(`targets.${target.id}: matrixAdapter ${target.matrixAdapter} missing ${adapterPath} and no matrixInvoke declared`);
}

function checkPackSupport(moduleName, target) {
  const kind = target.pack?.kind;
  if (!kind || kind === 'none') {
    return;
  }
  if (kind === 'npm') {
    if (target.id === 'ts' || target.distSegment === 'ts') {
      tsPackage(moduleName);
      return;
    }
    failures.push(`targets.${target.id}: npm pack kind has no sdk-packages descriptor`);
    return;
  }
}

function checkManifestConsistency(moduleName, profile) {
  if (profile.stage === 'staged') {
    const inputMaterializer = profile.matrix?.inputMaterializer;
    if (inputMaterializer !== undefined) {
      const manifestPath = `tests/modules/${moduleName}/matrix.manifest.json`;
      const absolutePath = resolve(repoRoot, manifestPath);
      if (!existsSync(absolutePath)) {
        failures.push(`${manifestPath}: missing input materializer manifest for staged modules.${moduleName}`);
      } else if (readJson(manifestPath).inputMaterializer !== inputMaterializer) {
        failures.push(`${manifestPath}: inputMaterializer diverges from modules.json (${moduleName})`);
      }
    }
    return;
  }
  const ofstd = modules.sdkCompositions?.ofstd;
  const isOfstdUnit = ofstd?.contractUnits?.includes(moduleName);
  const manifestPath = isOfstdUnit
    ? moduleName === 'foundation'
      ? 'tests/modules/ofstd/matrix.manifest.json'
      : `tests/modules/ofstd/${moduleName}.matrix.manifest.json`
    : `tests/modules/${moduleName}/matrix.manifest.json`;
  const absolutePath = resolve(repoRoot, manifestPath);
  if (!existsSync(absolutePath)) {
    failures.push(`${manifestPath}: missing matrix manifest for modules.${moduleName}`);
    return;
  }
  const manifest = readJson(manifestPath);
  const matrix = moduleName === 'foundation' && isOfstdUnit ? ofstd.matrix : profile.matrix;
  const expected = {
    module: moduleName,
    idl: profile.idl,
    tier1: matrix?.tier1 ?? [],
    tier2: matrix?.tier2 ?? [],
    suites: matrix?.suites ?? [],
    ...(matrix?.vectorCoverage === undefined ? {} : { vectorCoverage: matrix.vectorCoverage }),
    ...(matrix?.inputMaterializer === undefined ? {} : { inputMaterializer: matrix.inputMaterializer }),
    build: profile.build,
  };
  const actual = {
    module: manifest.module,
    idl: manifest.idl,
    tier1: manifest.tier1 ?? [],
    tier2: manifest.tier2 ?? [],
    suites: manifest.suites ?? [],
    ...(Object.hasOwn(manifest, 'vectorCoverage') ? { vectorCoverage: manifest.vectorCoverage } : {}),
    ...(Object.hasOwn(manifest, 'inputMaterializer') ? { inputMaterializer: manifest.inputMaterializer } : {}),
    build: manifest.build,
  };
  if (!deepEqual(actual, expected)) {
    failures.push(`${manifestPath}: matrix fields diverge from modules.json (${moduleName})`);
  }

  // 对非 staged 单元，若其自身 vectorCoverage 为 complete 或 partial，必须物理存在非空合法向量文件。
  const unitCoverage = profile.matrix?.vectorCoverage;
  if (unitCoverage === 'complete' || unitCoverage === 'partial') {
    const unitSuites = profile.matrix?.suites ?? [];
    if (!Array.isArray(unitSuites) || unitSuites.length === 0) {
      failures.push(`modules.${moduleName}.matrix: vectorCoverage=${unitCoverage} requires non-empty suites`);
    } else {
      const vectorDir = isOfstdUnit ? 'tests/modules/ofstd/vectors' : `tests/modules/${moduleName}/vectors`;
      for (const suite of unitSuites) {
        const vectorRelPath = `${vectorDir}/${suite}.json`;
        const vectorAbsPath = resolve(repoRoot, vectorRelPath);
        if (!existsSync(vectorAbsPath)) {
          failures.push(`${vectorRelPath}: missing vector suite for modules.${moduleName} (vectorCoverage=${unitCoverage})`);
          continue;
        }
        let parsed;
        try {
          parsed = JSON.parse(readFileSync(vectorAbsPath, 'utf8'));
        } catch (error) {
          failures.push(`${vectorRelPath}: invalid JSON vector file (${error instanceof Error ? error.message : String(error)})`);
          continue;
        }
        if (!Array.isArray(parsed) || parsed.length === 0) {
          failures.push(`${vectorRelPath}: vector suite must be a non-empty JSON array (${moduleName})`);
          continue;
        }
        for (let index = 0; index < parsed.length; index += 1) {
          const item = parsed[index];
          const hasId = Boolean(item && typeof item === 'object' && !Array.isArray(item)
            && typeof item.id === 'string' && item.id.trim().length > 0);
          const hasAction = Boolean(hasId && (
            (typeof item.method === 'string' && item.method.trim().length > 0)
            || (typeof item.operation === 'string' && item.operation.trim().length > 0)
            || (Array.isArray(item.steps) && item.steps.length > 0)
          ));
          if (!hasId || !hasAction) {
            failures.push(`${vectorRelPath}[${index}]: vector entry must define non-empty string id and method/operation/steps (${moduleName})`);
          }
        }
      }
    }
  }
}

function assertNoReadsFields(value, pathLabel) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoReadsFields(item, `${pathLabel}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === 'reads_fields') {
      failures.push(`${pathLabel}: forbidden key reads_fields (belongs in idlc-schema-map only)`);
    }
    assertNoReadsFields(child, `${pathLabel}.${key}`);
  }
}
