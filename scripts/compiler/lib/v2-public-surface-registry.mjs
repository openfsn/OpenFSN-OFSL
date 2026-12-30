import { readJson } from '../../lib/ofsl-contract-utils.mjs';

export const V2_PUBLIC_SURFACE_REGISTRY_PATH = 'ofsl/registry/v2-public-surface.json';
export const MODULE_REGISTRY_PATH = 'ofsl/registry/modules.json';
export const SUBJECT_ONLY_PUBLIC_VERB = '[]';
export const PUBLIC_OWNER_PATTERN_SOURCE = '^(?:[a-z][a-z0-9_]{0,127}\\.)*(?:[A-Z][A-Za-z0-9]{0,127}|[A-Z][A-Z0-9]*_[0-9]+)$';
export const PUBLIC_OWNER_PATTERN = new RegExp(PUBLIC_OWNER_PATTERN_SOURCE);
export const PUBLIC_SUBJECT_PATTERN = /^[a-z][a-z0-9_]{0,127}$/;

const registry = normalizeRegistry(readJson(V2_PUBLIC_SURFACE_REGISTRY_PATH));
const moduleRegistry = readJson(MODULE_REGISTRY_PATH);
const closedVerbSet = new Set(registry.closedVerbs);
const subjectOnlySet = new Set(registry.subjectOnlyOneShotSubjects);

export const V2_PUBLIC_SURFACE_REGISTRY = registry;

export function isClosedPublicVerb(verb) {
  return typeof verb === 'string' && closedVerbSet.has(verb);
}

export function isRegisteredSubjectOnlyOneShotSubject(subject) {
  return typeof subject === 'string' && subjectOnlySet.has(subject);
}

export function isSubjectOnlyPublicVerb(verb) {
  return verb === SUBJECT_ONLY_PUBLIC_VERB || (Array.isArray(verb) && verb.length === 0);
}

export function expectedPublicCSymbol(subject, verb, { moduleName, directResourceBoundary = false } = {}) {
  const unit = directResourceBoundary ? resolveFamilyUnitCSymbolNamespace(moduleName) : null;
  const cSubject = unit && subject !== unit ? `${unit}_${subject}` : subject;
  if (isSubjectOnlyPublicVerb(verb)) return `ofsn_${subject}`;
  return `ofsn_${cSubject}_${verb}`;
}

export function resolveFamilyUnitCSymbolNamespace(moduleName) {
  const family = moduleRegistry?.modules?.[moduleName]?.family;
  if (typeof family !== 'string' || family.length === 0) return null;
  const prefix = `${family}_`;
  if (typeof moduleName !== 'string' || !moduleName.startsWith(prefix) || moduleName.length === prefix.length) return null;
  return moduleName.slice(prefix.length);
}

export function isCanonicalDirectResourcePublicSubject(subject, moduleName) {
  const unit = resolveFamilyUnitCSymbolNamespace(moduleName);
  if (!unit || typeof subject !== 'string') return true;
  return subject === unit || !subject.startsWith(`${unit}_`);
}

export function resourceCStemFromDestroySymbol(symbol) {
  const match = /^ofsn_([a-z][a-z0-9_]*)_destroy$/.exec(symbol ?? '');
  return match?.[1] ?? null;
}

export function isCanonicalResourceLifecycleDestroyCSymbol(symbol, moduleName) {
  const stem = resourceCStemFromDestroySymbol(symbol);
  if (!stem) return false;
  const unit = resolveFamilyUnitCSymbolNamespace(moduleName);
  if (!unit) return true;
  if (stem === unit) return true;
  if (!stem.startsWith(`${unit}_`)) return false;
  const resourceSubject = stem.slice(unit.length + 1);
  return resourceSubject.length > 0 && resourceSubject !== unit && !resourceSubject.startsWith(`${unit}_`);
}

function normalizeRegistry(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${V2_PUBLIC_SURFACE_REGISTRY_PATH} 必须是 object`);
  }
  if (value.registryVersion !== '2.0.0') {
    throw new Error(`${V2_PUBLIC_SURFACE_REGISTRY_PATH} registryVersion 必须为 2.0.0`);
  }
  const closedVerbs = normalizeList(value.closedVerbs, 'closedVerbs');
  const subjectOnlyOneShotSubjects = normalizeList(value.subjectOnlyOneShotSubjects, 'subjectOnlyOneShotSubjects');
  if (closedVerbs.includes(SUBJECT_ONLY_PUBLIC_VERB)) {
    throw new Error(`${V2_PUBLIC_SURFACE_REGISTRY_PATH} closedVerbs 不得包含 subject-only 标记`);
  }
  return Object.freeze({
    registryVersion: value.registryVersion,
    closedVerbs: Object.freeze(closedVerbs),
    subjectOnlyOneShotSubjects: Object.freeze(subjectOnlyOneShotSubjects),
  });
}

function normalizeList(value, field) {
  if (!Array.isArray(value) || value.length === 0 || !value.every((item) => typeof item === 'string' && PUBLIC_SUBJECT_PATTERN.test(item))) {
    throw new Error(`${V2_PUBLIC_SURFACE_REGISTRY_PATH} ${field} 必须是 non-empty lower_snake 列表`);
  }
  if (new Set(value).size !== value.length || value.some((item, index) => index > 0 && value[index - 1] >= item)) {
    throw new Error(`${V2_PUBLIC_SURFACE_REGISTRY_PATH} ${field} 必须严格升序且无重复`);
  }
  return [...value];
}
