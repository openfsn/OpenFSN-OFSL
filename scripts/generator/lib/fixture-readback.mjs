// Batch C 隔离 readback：只记录 Generator fixture 投影，绝不写入候选或正式迁移证据目录。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

import { repoRoot } from '../../lib/ofsl-contract-utils.mjs';
import { isCAbiStageArtifact, listCAbiStageScopeViolations } from './generation-observation.mjs';

const FIXTURE_READBACK_FILE = 'generator-fixture-readback.json';
const FIXTURE_MANIFEST_FILE = 'generator-fixture-candidate-manifest.json';

export function buildFixtureReadback({ context, artifactPlans, failures = [] }) {
  if (context?.deliveryProfile !== 'test_fixture' || context?.isV2 !== true) {
    failures.push('fixture readback 只允许 v2 test_fixture delivery profile');
    return null;
  }
  if (!Array.isArray(artifactPlans) || artifactPlans.length === 0) {
    failures.push('fixture readback 需要非空生成产物计划');
    return null;
  }
  const failureCount = failures.length;
  assertCAbiFirstOrdering(artifactPlans, failures);
  if (failures.length > failureCount) return null;
  const functions = context.functions
    .map((fn) => fixtureFunctionProjection(fn))
    .sort((left, right) => compareOrdinal(left.cSymbol, right.cSymbol));
  assertUniqueExportedSymbols(functions, failures);
  const artifacts = artifactPlans.map((plan) => ({
    path: plan.relativeOutputPath,
    template: plan.templatePath,
    sha256: sha256(plan.text ?? ''),
  }));
  const readback = {
    fixtureSchemaVersion: '1.0.0',
    scope: 'generator-c-abi-fixture-only',
    module: context.moduleName,
    idlVersion: context.idl.idlVersion,
    compositeTransport: context.v2Projection?.compositeTransport,
    valueCodec: context.v2Projection?.valueCodec,
    owners: context.publicOwnerModels,
    artifacts,
    functions,
  };
  return withDigest(readback, 'readbackDigest');
}

export function buildFixtureCandidateManifest(readback) {
  if (!readback || typeof readback !== 'object') return null;
  return withDigest({
    fixtureSchemaVersion: '1.0.0',
    scope: 'generator-c-abi-fixture-only',
    candidateInputs: {
      module: readback.module,
      idlVersion: readback.idlVersion,
      artifactDigest: sha256(stableJson(readback.artifacts)),
      readbackDigest: readback.readbackDigest,
    },
  }, 'manifestDigest');
}

export function materializeFixtureEvidence({
  outputRoot,
  readback,
  candidateManifest,
  checkOnly = false,
  reuseGenerated = false,
  failures = [],
}) {
  const root = resolve(outputRoot ?? '');
  if (!isFixtureTempRoot(root)) {
    failures.push('fixture readback 输出必须位于仓库 temp/** 隔离目录');
    return {};
  }
  if (reuseGenerated && !checkOnly) {
    failures.push('reuse-generated 只能与 check-only 一起使用');
    return {};
  }
  const documents = [
    [FIXTURE_READBACK_FILE, readback],
    ...(candidateManifest ? [[FIXTURE_MANIFEST_FILE, candidateManifest]] : []),
  ];
  const paths = Object.fromEntries(documents.map(([name]) => [name, resolve(root, name)]));
  for (const [name, document] of documents) {
    const path = paths[name];
    const text = `${stableJson(document)}\n`;
    if (checkOnly) {
      if (!existsSync(path)) {
        failures.push(`fixture readback 缺失：${name}`);
      } else if (readFileSync(path, 'utf8') !== text) {
        failures.push(`fixture readback 不可复用：${name}`);
      }
    } else {
      mkdirSync(root, { recursive: true });
      writeFileSync(path, text, 'utf8');
    }
  }
  return paths;
}

export function validateFixtureReadback(value, failures = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    failures.push('fixture readback 必须是 object');
    return false;
  }
  if (value.scope !== 'generator-c-abi-fixture-only' || value.fixtureSchemaVersion !== '1.0.0') {
    failures.push('fixture readback scope 或 schemaVersion 无效');
  }
  if (!Array.isArray(value.artifacts) || !Array.isArray(value.functions) || !Array.isArray(value.owners)) {
    failures.push('fixture readback 缺少 artifacts/functions/owners');
  } else {
    const scopeViolations = listCAbiStageScopeViolations(value.artifacts);
    if (scopeViolations.length > 0) {
      failures.push(`fixture C ABI readback 包含下游 projection：${formatCAbiStageScopeViolations(scopeViolations)}`);
    }
  }
  if (value.readbackDigest !== sha256(stableJson(withoutDigest(value, 'readbackDigest')))) {
    failures.push('fixture readback digest 不匹配');
  }
  return failures.length === 0;
}

function fixtureFunctionProjection(fn) {
  const cAbi = fn.cAbi ?? {};
  return {
    name: fn.name,
    publicOwner: fn.publicOwner,
    exposure: fn.exposure,
    subject: fn.publicSubject,
    verb: fn.publicVerb,
    cSymbol: cAbi.cName,
    cSignature: cAbi.prototype,
    requiresContext: cAbi.requiresAuth === true,
    requires: cAbi.requires ?? [],
    resourceLifecycle: cAbi.resourceLifecycle,
    resourceResult: fn.resource_result ?? null,
    params: (cAbi.params ?? []).map(carrierProjection),
    result: carrierProjection(cAbi.returns),
  };
}

function carrierProjection(model = {}) {
  return {
    name: model.name ?? null,
    abiKind: model.abiKind,
    ownership: model.ownership ?? null,
    cDeclarations: model.cDecls ?? [],
  };
}

function assertCAbiFirstOrdering(plans, failures) {
  const paths = plans.map((plan) => plan.relativeOutputPath);
  const indexOf = (pattern) => paths.findIndex((path) => pattern.test(path));
  const header = indexOf(/^cpp[\\/]c_api[\\/]/);
  const glue = indexOf(/^dist[\\/]cpp[\\/].+_c_api(?:\.part-\d{3})?\.cpp$/);
  if ([header, glue].some((index) => index < 0)) {
    failures.push('fixture C ABI readback 必须覆盖 C header 与 glue');
    return;
  }
  const scopeViolations = listCAbiStageScopeViolations(plans);
  if (scopeViolations.length > 0) {
    failures.push(`fixture C ABI readback 包含下游 projection：${formatCAbiStageScopeViolations(scopeViolations)}`);
    return;
  }
  if (!(header < glue)) {
    failures.push('fixture C ABI readback 顺序必须是 C header → glue');
  }
}

function formatCAbiStageScopeViolations(violations) {
  return violations.map(({ index, path, template }) => `artifacts[${index}]{path=${path},template=${template}}`).join(', ');
}

function assertUniqueExportedSymbols(functions, failures) {
  const seen = new Set();
  for (const fn of functions) {
    for (const symbol of [fn.cSymbol].filter(Boolean)) {
      if (seen.has(symbol)) failures.push(`fixture C export 重复：${symbol}`);
      seen.add(symbol);
    }
  }
}

function withDigest(value, field) {
  return { ...value, [field]: sha256(stableJson(value)) };
}

function withoutDigest(value, field) {
  const { [field]: _ignored, ...rest } = value;
  return rest;
}

function stableJson(value) {
  return JSON.stringify(sortValue(value), null, 2);
}

function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortValue(value[key])]));
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function compareOrdinal(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isFixtureTempRoot(path) {
  const tempRoot = resolve(repoRoot, 'temp');
  const relation = relative(tempRoot, path);
  return relation !== '' && relation !== '..' && !relation.startsWith(`..${sep}`);
}
