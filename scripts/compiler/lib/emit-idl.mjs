import { readJson, validateJsonAgainstSchema } from '../../lib/ofsl-contract-utils.mjs';
import { canonicalizeIr } from './canonicalize-ir.mjs';
import { resolveTypeProfile } from './type-registry.mjs';

// EmitIDLPass：对 IR 做 Class B 过滤后 deterministic 投影到 IDL（不做语义修复）。
export function emitIdl(irNode, failures, profile = 'v1') {
  const typeProfile = resolveTypeProfile(profile);
  const projected = canonicalizeIr({
    ...stripClassB(irNode),
    $schema: typeProfile.idlSchemaPath,
    idlVersion: typeProfile.idlVersion,
  });
  delete projected.irVersion;
  delete projected.since;

  validateEmittedIdlArtifact(projected, failures, typeProfile);
  return projected;
}

function validateEmittedIdlArtifact(idlNode, failures, typeProfile) {
  const idlSchema = readJson(typeProfile.idlSchemaPath.replace(/^(\.\.\/)+/, ''));
  failures.push(...validateJsonAgainstSchema(idlNode, idlSchema).map((item) => `IDL artifact ${item}`));
  collectKeys(idlNode, '$', failures);
}

function collectKeys(value, path, failures) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectKeys(item, `${path}[${index}]`, failures));
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key.startsWith('_')) {
      failures.push(`IDL artifact ${path}: Class B key ${key} leaked into IDL`);
    }
    collectKeys(child, `${path}.${key}`, failures);
  }
}

function stripClassB(value) {
  if (Array.isArray(value)) {
    return value.map(stripClassB);
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (key.startsWith('_')) {
      continue;
    }
    out[key] = stripClassB(child);
  }
  return out;
}
