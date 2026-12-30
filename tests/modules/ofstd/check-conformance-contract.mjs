import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateJsonAgainstSchema } from '../../../scripts/lib/ofsl-contract-utils.mjs';

// @aiep ofsl-ofstd-v0-3-0-memory-buffer-text-encoding-plan#feature/memory-text-conformance

const moduleDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(moduleDir, '../../..');
const maxNamedTypeDepth = 32;
export function loadOfstdCatalog(root = repoRoot) {
  const registry = readJson(resolve(root, 'ofsl/registry/modules.json'));
  const composition = registry.sdkCompositions?.ofstd;
  if (!composition || !Array.isArray(composition.contractUnits) || composition.contractUnits.length === 0) {
    throw new Error('modules.json 必须登记非空 sdkCompositions.ofstd.contractUnits');
  }

  const ofstdDir = resolve(root, 'tests/modules/ofstd');
  const entries = composition.contractUnits.map((moduleName) => {
    const profile = registry.modules?.[moduleName];
    if (!profile) {
      throw new Error(`modules.json 缺少 OFSTD contract unit module profile: ${moduleName}`);
    }
    const suites = profile.matrix?.suites;
    if (!Array.isArray(suites) || suites.length !== 1 || typeof suites[0] !== 'string') {
      throw new Error(`modules.json OFSTD module suite 必须唯一且为字符串: ${moduleName}`);
    }
    const suite = suites[0];
    const manifestFile = moduleName === 'foundation' ? 'matrix.manifest.json' : `${moduleName}.matrix.manifest.json`;
    const vectorCoverage = profile.matrix?.vectorCoverage;
    if (!['complete', 'partial', 'stateful'].includes(vectorCoverage)) {
      throw new Error(`modules.json OFSTD vectorCoverage 无效: ${moduleName}`);
    }
    const vectorPath = resolve(ofstdDir, 'vectors', `${suite}.json`);
    const hasVectors = existsSync(vectorPath);
    return {
      moduleName,
      suite,
      profile,
      manifestFile,
      hasVectors,
      expectedSequential: hasVectors,
      vectorCoverage,
      expectedStateful: vectorCoverage === 'stateful',
      isFoundation: moduleName === 'foundation',
    };
  });

  const suites = entries.map((entry) => entry.suite);
  const foundation = entries.find((entry) => entry.isFoundation);
  if (!foundation) {
    throw new Error('modules.json OFSTD contractUnits 必须包含 foundation');
  }

  return {
    registry,
    composition,
    entries,
    unitEntries: entries.filter((entry) => !entry.isFoundation),
    unitNames: entries.filter((entry) => !entry.isFoundation).map((entry) => entry.moduleName),
    suites,
    expectedManifests: Object.fromEntries(entries
      .filter((entry) => !entry.isFoundation)
      .map((entry) => [entry.moduleName, {
        module: entry.moduleName,
        idl: entry.profile.idl,
        sdkSurface: entry.profile.sdkSurface,
        tier1: entry.profile.matrix.tier1,
        tier2: entry.profile.matrix.tier2,
        suites: [entry.suite],
        sequential: entry.expectedSequential,
        stateful: entry.expectedStateful,
        vectorCoverage: entry.vectorCoverage,
        build: entry.profile.build,
      }])),
    expectedAggregate: {
      module: foundation.moduleName,
      idl: foundation.profile.idl,
      tier1: composition.matrix.tier1,
      tier2: composition.matrix.tier2,
      suites,
      vectorCoverage: foundation.profile.matrix.vectorCoverage,
      build: foundation.profile.build,
    },
  };
}

export function loadConformanceSchemas(root = repoRoot) {
  return {
    manifest: readJson(resolve(root, 'ofsl/schema/matrix-manifest.v1.schema.json')),
    vectors: readJson(resolve(root, 'ofsl/schema/matrix-vector-suite.v1.schema.json')),
  };
}

export function loadConformanceSnapshot(root = repoRoot) {
  const ofstdDir = resolve(root, 'tests/modules/ofstd');
  const catalog = loadOfstdCatalog(root);
  return {
    catalog,
    schemas: loadConformanceSchemas(root),
    errors: readJson(resolve(root, 'ofsl/registry/errors.json')),
    aggregate: readJson(resolve(ofstdDir, 'matrix.manifest.json')),
    units: Object.fromEntries(catalog.unitEntries.map((entry) => [entry.moduleName, {
      manifest: readJson(resolve(ofstdDir, entry.manifestFile)),
      idl: readJson(resolve(root, entry.profile.idl)),
      ...(entry.hasVectors
        ? { vectors: readJson(resolve(ofstdDir, 'vectors', `${entry.suite}.json`)) }
        : {}),
    }])),
  };
}

export function validateOfstdConformanceSnapshot(input = repoRoot) {
  if (input && typeof input === 'object' && input.unit && input.manifest && input.idl
    && Object.prototype.hasOwnProperty.call(input, 'vectors')) {
    const root = input.repoRoot ?? repoRoot;
    const findings = [];
    const schemas = input.schemas ?? loadConformanceSchemas(root);
    const errors = input.errors ?? readJson(resolve(root, 'ofsl/registry/errors.json'));
    const catalog = input.catalog ?? loadOfstdCatalog(root);
    validateUnit(
      input.unit,
      { manifest: input.manifest, vectors: input.vectors, idl: input.idl },
      schemas,
      errors,
      findings,
      catalog,
    );
    return structuredResult(findings);
  }
  const snapshot = typeof input === 'string' ? loadConformanceSnapshot(input) : input;
  const findings = [];
  const catalog = snapshot.catalog ?? loadOfstdCatalog(snapshot.repoRoot ?? repoRoot);
  validateAggregate(snapshot.aggregate, findings, catalog);

  for (const name of catalog.unitNames) {
    const unit = snapshot.units?.[name];
    if (!unit) {
      findings.push(`unit:${name}:missing`);
      continue;
    }
    validateUnit(
      name,
      unit,
      snapshot.schemas,
      snapshot.errors,
      findings,
      catalog,
    );
  }
  return structuredResult(findings);
}

function validateUnit(name, unit, schemas, errors, findings, catalog) {
  validateManifest(name, unit.manifest, findings, catalog);
  const entry = catalog.entries.find((item) => item.moduleName === name);
  if (!Array.isArray(unit.vectors)) {
    if (entry?.vectorCoverage !== 'stateful') findings.push(`vectors:${name}:missing`);
    return;
  }
  validateVectors(
    name,
    unit.idl,
    unit.vectors,
    errors,
    findings,
    catalog,
    unit.manifest?.stateful === true,
    entry?.vectorCoverage,
  );
  validateSchemaIfClean(unit.vectors, schemas?.vectors, `vectors:${name}:schema`, findings, `vectors:${name}:`);
}

function structuredResult(findings) {
  const failures = [...new Set(findings)].map((code) => ({ code }));
  return { ok: failures.length === 0, failures };
}

function validateAggregate(manifest, findings, catalog) {
  const expected = catalog.expectedAggregate;
  compareManifestFields(manifest, expected, 'manifest:aggregate', findings);
}

function validateManifest(name, manifest, findings, catalog) {
  compareManifestFields(
    manifest,
    catalog.expectedManifests[name],
    `manifest:${name}`,
    findings,
  );
  if ('skipAdapters' in (manifest ?? {}) || 'localAdapters' in (manifest ?? {})) {
    findings.push(`manifest:${name}:adapter-bypass`);
  }
}

function compareManifestFields(actual, expected, prefix, findings, optionalKeys = []) {
  if (!actual || typeof actual !== 'object' || !expected || typeof expected !== 'object') {
    findings.push(`${prefix}:shape`);
    return;
  }
  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = Object.keys(expected).sort();
  const requiredKeys = expectedKeys.filter((key) => !optionalKeys.includes(key));
  const hasUnexpectedKey = actualKeys.some((key) => !expectedKeys.includes(key));
  const hasMissingRequiredKey = requiredKeys.some((key) => !actualKeys.includes(key));
  if (hasUnexpectedKey || hasMissingRequiredKey) findings.push(`${prefix}:shape`);
  for (const [key, value] of Object.entries(expected)) {
    if (optionalKeys.includes(key) && !actualKeys.includes(key)) continue;
    if (JSON.stringify(actual[key]) !== JSON.stringify(value)) findings.push(`${prefix}:${toKebab(key)}`);
  }
}

function validateVectors(name, idl, vectors, errorRegistry, findings, catalog, stateful, vectorCoverage) {
  if (!Array.isArray(vectors) || vectors.length === 0) {
    findings.push(`vectors:${name}:empty`);
    return;
  }
  const functions = idl?.services?.[catalog.expectedManifests[name].sdkSurface]?.functions ?? {};
  const methodNames = Object.keys(functions);
  const ids = new Set();
  const coveredMethods = new Set();
  const twoPhaseGroups = new Map();

  for (const vector of vectors) {
    const prefix = `vectors:${name}:${vector.id ?? 'unknown'}`;
    if (ids.has(vector.id)) findings.push(`vectors:${name}:duplicate-id:${vector.id}`);
    ids.add(vector.id);
    if (('skipAdapters' in vector || 'adapters' in vector) && !stateful) {
      findings.push(`${prefix}:adapter-bypass`);
    }
    if (!(vector.method in functions)) {
      findings.push(`vectors:${name}:unknown-method:${vector.method}`);
      continue;
    }
    coveredMethods.add(vector.method);
    const contract = functions[vector.method];
    validateInput(prefix, contract, vector, findings, idl.types);
    validateExpectation(name, prefix, contract, vector, errorRegistry, findings, stateful, idl.types);
    validateCardinality(prefix, contract, vector, findings);
    collectTwoPhase(name, vector, contract, errorRegistry, twoPhaseGroups, findings);
  }

  if (vectorCoverage === 'complete') {
    for (const method of methodNames) {
      if (!coveredMethods.has(method) && matrixRequired(functions[method], idl)) {
        findings.push(`vectors:${name}:missing-method:${method}`);
      }
    }
  }
  validateTwoPhaseGroups(name, twoPhaseGroups, findings);
  if (name === 'numeric') validateNumericCoverage(vectors, findings);
  if (name === 'math') validateMathCoverage(vectors, findings);
}

function matrixRequired(contract, idl) {
  const params = contract?.params ?? [];
  const resourceNames = new Set(Object.entries(idl?.types ?? {})
    .filter(([, definition]) => definition?.kind === 'resource')
    .map(([name]) => name));
  const carrierTypes = [...params.map((param) => param.type?.type), contract?.returns?.type];
  if (carrierTypes.some((type) => resourceNames.has(type))) return false;
  if (contract?.returns?.type === 'void' && !params.some((param) => param.direction === 'out')) return false;
  return true;
}

function validateInput(prefix, contract, vector, findings, typeDefinitions) {
  const params = contract.params ?? [];
  const expectedParams = params.filter((param) => param.direction !== 'out');
  const expectedNames = expectedParams.map((param) => param.name).sort();
  const actualNames = Object.keys(vector.input?.args ?? {}).sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    findings.push(`${prefix}:input-keys`);
    return;
  }
  for (const param of expectedParams) {
    const value = vector.input.args[param.name];
    const special = invalidScalarCode(value);
    if (special) findings.push(`${prefix}:${special}`);
    else if (!matchesIdlType(value, param.type, typeDefinitions, {
      allowOutOfRangeEnum: vector.expect?.error?.name === 'OFSN_ERR_INVALID_ARG',
    })) findings.push(`${prefix}:input-type:${param.name}`);
  }
}

function validateExpectation(name, prefix, contract, vector, errorRegistry, findings, stateful, typeDefinitions) {
  const expect = vector.expect;
  const keys = expect && typeof expect === 'object' ? Object.keys(expect) : [];
  if (keys.length !== 1 || !['value', 'bytes', 'error', 'json'].includes(keys[0])) {
    findings.push(`${prefix}:expect-union`);
    return;
  }
  if (keys[0] === 'json') {
    if (!stateful) findings.push(`${prefix}:expect-union`);
    return;
  }
  if (keys[0] === 'error') {
    const registered = errorRegistry?.global?.find((entry) => entry.code === expect.error?.code);
    if (registered?.name !== expect.error?.name || expect.error?.module !== name) {
      findings.push(`${prefix}:error-registry`);
    }
    if (vector.boundary?.sentinel !== true) findings.push(`${prefix}:missing-sentinel`);
    return;
  }

  const outParams = (contract.params ?? []).filter((param) => param.direction === 'out');
  if (outParams.length > 0) {
    if (keys[0] !== 'value' || !isRecord(expect.value)) {
      findings.push(`${prefix}:result-kind`);
      return;
    }
    const actualKeys = Object.keys(expect.value).sort();
    const expectedKeys = outParams.map((param) => param.name).sort();
    if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) findings.push(`${prefix}:result-keys`);
    for (const param of outParams) {
      if (!matchesIdlType(expect.value[param.name], param.type, typeDefinitions)) findings.push(`${prefix}:result-type:${param.name}`);
    }
    return;
  }

  const returnType = contract.returns?.type;
  if (returnType === 'bytes') {
    if (keys[0] !== 'bytes' || !isBytesTag(expect.bytes)) findings.push(`${prefix}:result-kind`);
  } else if (keys[0] !== 'value' || !matchesIdlType(expect.value, contract.returns, typeDefinitions)) {
    findings.push(`${prefix}:result-kind`);
  }
}

function validateCardinality(prefix, contract, vector, findings) {
  const cardinality = vector.boundary?.cardinality;
  if (!cardinality) return;
  const length = resultLength(contract, vector.expect);
  if (length === null) {
    findings.push(`${prefix}:cardinality-non-buffer`);
    return;
  }
  const expected = length === 0 ? 'zero' : length === 1 ? 'one' : 'many';
  if (cardinality !== expected) findings.push(`${prefix}:cardinality-mismatch`);
}

function collectTwoPhase(name, vector, contract, errorRegistry, groups, findings) {
  const spec = vector.boundary?.twoPhase;
  if (!spec) return;
  const prefix = `vectors:${name}:two-phase:${vector.method}:${spec.scenario ?? 'unknown'}`;
  const length = resultLength(contract, vector.expect);
  if (length === null || vector.expect?.error) {
    findings.push(`${prefix}:non-buffer`);
    return;
  }
  const capacity = decodeU64(spec.capacity);
  const required = decodeU64(spec.cAbi?.required);
  const status = spec.cAbi?.status;
  const outputUnchanged = spec.cAbi?.outputUnchanged;
  if (!spec.scenario || !['probe', 'exact', 'undersized'].includes(spec.phase) || capacity === null || required === null
    || !isRecord(status) || !Number.isInteger(status.code) || typeof status.name !== 'string' || typeof outputUnchanged !== 'boolean') {
    findings.push(`${prefix}:shape`);
    return;
  }
  if (required !== BigInt(length)) findings.push(`${prefix}:required-length`);
  const registered = errorRegistry?.global?.find((entry) => entry.code === status.code);
  if (registered?.name !== status.name) findings.push(`${prefix}:status-registry`);
  const entries = groups.get(prefix) ?? [];
  entries.push({ vector, capacity, required, spec, status, outputUnchanged });
  groups.set(prefix, entries);
}

function validateTwoPhaseGroups(name, groups, findings) {
  for (const [prefix, entries] of groups) {
    const phases = entries.map((entry) => entry.spec.phase).sort();
    const sameContract = entries.every((entry) =>
      JSON.stringify(entry.vector.input) === JSON.stringify(entries[0].vector.input)
      && JSON.stringify(entry.vector.expect) === JSON.stringify(entries[0].vector.expect));
    if (JSON.stringify(phases) !== JSON.stringify(['exact', 'probe', 'undersized']) || entries.length !== 3 || !sameContract) {
      findings.push(`${prefix}:phase-set`);
      continue;
    }
    const sameRequired = entries.every((entry) => entry.required === entries[0].required && entry.required > 0n);
    if (!sameRequired) findings.push(`${prefix}:required-consistency`);
    for (const entry of entries) {
      const { phase } = entry.spec;
      const expectedStatus = phase === 'undersized'
        ? { code: -3, name: 'OFSN_ERR_BUFFER_TOO_SMALL' }
        : { code: 0, name: 'OFSN_OK' };
      if (entry.status.code !== expectedStatus.code || entry.status.name !== expectedStatus.name) findings.push(`${prefix}:status`);
      const valid = phase === 'probe'
        ? entry.capacity === 0n && entry.outputUnchanged === true
        : phase === 'exact'
          ? entry.capacity === entry.required && entry.outputUnchanged === false
          : entry.required > 0n && entry.capacity === entry.required - 1n && entry.outputUnchanged === true;
      if (!valid) findings.push(`${prefix}:phase-semantics`);
    }
  }
}

function validateNumericCoverage(vectors, findings) {
  const binary = vectors.filter((vector) => vector.method === 'binary');
  for (let operation = 1; operation <= 9; operation += 1) {
    const group = binary.filter((vector) => vector.input?.args?.operation === operation);
    if (group.length === 0) findings.push(`vectors:numeric:missing-operation:${operation}`);
    const supported = [1, 2, 3, 4, 5, 8, 9].includes(operation);
    const classified = supported
      ? group.some((vector) => vector.tags?.includes('supported') && !vector.expect?.error)
      : group.some((vector) => vector.tags?.includes('unsupported') && vector.expect?.error);
    if (group.length > 0 && !classified) findings.push(`vectors:numeric:operation-classification:${operation}`);
  }
}

function validateMathCoverage(vectors, findings) {
  for (let operation = 1; operation <= 5; operation += 1) {
    for (const type of [1, 2]) {
      const covered = vectors.some((vector) =>
        vector.method === 'unary' && vector.input?.args?.operation === operation
        && vector.input?.args?.type === type && !vector.expect?.error);
      if (!covered) findings.push(`vectors:math:missing-operation-type:${operation}:${type}`);
    }
  }
}

function matchesIdlType(value, typeSpec, typeDefinitions, options = {}, state = { depth: 0, active: new Set() }) {
  const type = typeSpec?.type;
  if (type === 'uint64') return isU64Tag(value);
  if (type === 'int64') return isI64Tag(value);
  if (type === 'bytes') return isBytesTag(value);
  if (type === 'string') return typeof value === 'string';
  if (type === 'bool') return typeof value === 'boolean';
  if (['uint8', 'uint16', 'uint32'].includes(type)) return Number.isSafeInteger(value) && value >= 0;
  if (['int8', 'int16', 'int32'].includes(type)) return Number.isSafeInteger(value);
  if (['float32', 'float64'].includes(type)) return typeof value === 'number' && Number.isFinite(value);
  if (type === 'array') {
    return Array.isArray(value)
      && state.depth < maxNamedTypeDepth
      && value.every((item) => matchesIdlType(
        item,
        typeSpec.items,
        typeDefinitions,
        options,
        { depth: state.depth + 1, active: state.active },
      ));
  }
  if (type === 'void') return value === undefined;

  const definition = typeDefinitions?.[type];
  if (!definition || state.depth >= maxNamedTypeDepth || state.active.has(type)) return false;
  if (definition.kind === 'enum') {
    if (!Number.isSafeInteger(value)) return false;
    return options.allowOutOfRangeEnum === true
      || definition.values?.some((entry) => entry?.value === value) === true;
  }
  if (definition.kind !== 'struct' || !Array.isArray(definition.fields) || !isRecord(value)) return false;

  const expectedNames = definition.fields.map((field) => field.name).sort();
  const actualNames = Object.keys(value).sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) return false;

  const active = new Set(state.active);
  active.add(type);
  const nestedState = { depth: state.depth + 1, active };
  return definition.fields.every((field) => matchesIdlType(
    value[field.name],
    field.type,
    typeDefinitions,
    options,
    nestedState,
  ));
}

function resultLength(contract, expect) {
  if ((contract.params ?? []).some((param) => param.direction === 'out')) return null;
  if (contract.returns?.type === 'string' && typeof expect?.value === 'string') {
    return new TextEncoder().encode(expect.value).length;
  }
  if (contract.returns?.type === 'bytes' && isBytesTag(expect?.bytes)) return expect.bytes.$ofslBytesHex.length / 2;
  return null;
}

function invalidScalarCode(value) {
  if (typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)) return 'naked-large-integer';
  if (isRecord(value)) {
    const tag = Object.keys(value).find((key) => key.startsWith('$ofsl'));
    if (tag && !['$ofslU64', '$ofslI64', '$ofslBytesHex'].includes(tag)) return `invalid-tag:${tag}`;
  }
  return null;
}

function isU64Tag(value) {
  if (!isRecord(value) || Object.keys(value).length !== 1 || typeof value.$ofslU64 !== 'string') return false;
  if (!/^(0|[1-9][0-9]{0,19})$/.test(value.$ofslU64)) return false;
  return BigInt(value.$ofslU64) <= 18446744073709551615n;
}

function isI64Tag(value) {
  if (!isRecord(value) || Object.keys(value).length !== 1 || typeof value.$ofslI64 !== 'string') return false;
  if (!/^(0|-?[1-9][0-9]{0,18})$/.test(value.$ofslI64)) return false;
  const parsed = BigInt(value.$ofslI64);
  return parsed >= -9223372036854775808n && parsed <= 9223372036854775807n;
}

function isBytesTag(value) {
  return isRecord(value) && Object.keys(value).length === 1
    && typeof value.$ofslBytesHex === 'string' && /^(?:[0-9a-f]{2})*$/.test(value.$ofslBytesHex);
}

function decodeU64(value) {
  return isU64Tag(value) ? BigInt(value.$ofslU64) : null;
}

function validateSchemaIfClean(value, schema, code, findings, prefix) {
  if (!schema || findings.some((finding) => finding.startsWith(prefix))) return;
  if (validateJsonAgainstSchema(value, schema).length > 0) findings.push(code);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toKebab(value) {
  return value.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = validateOfstdConformanceSnapshot(loadConformanceSnapshot());
  if (!result.ok) {
    for (const failure of result.failures) console.error(failure.code);
    process.exitCode = 1;
  } else {
    console.log('OFSTD Numeric/Math/Binary conformance 静态契约检查通过');
  }
}
