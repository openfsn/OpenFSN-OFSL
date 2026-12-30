import { createHash } from 'node:crypto';

// @aiep ofsl-ofstd-v0-1-0-foundation-ssot-plan#feature/generator-sdk-extension
// 校验 SDK 聚合只显式引用已注册契约单元，禁止递归聚合和 reserved Foundation 冒用。
export function validateSdkCompositions(registry) {
  const failures = [];
  const modules = registry?.modules ?? {};
  const compositions = registry?.sdkCompositions ?? {};
  const activeProfiles = registry?.activeProfiles;

  if (!Array.isArray(activeProfiles) || activeProfiles.length === 0) {
    failures.push('activeProfiles: one non-empty registry-owned profile list is required');
  } else if (new Set(activeProfiles).size !== activeProfiles.length) {
    failures.push('activeProfiles: profile names must be unique');
  }

  for (const [moduleName, profile] of Object.entries(modules)) {
    if (profile?.contractKind === 'foundation' && moduleName !== 'foundation') {
      failures.push(`modules.${moduleName}: reserved foundation contract kind is only allowed for modules.foundation`);
    }
    if (moduleName === 'foundation' && profile?.contractKind !== 'foundation') {
      failures.push('modules.foundation: reserved foundation contract kind is required');
    }
  }

  for (const [compositionName, composition] of Object.entries(compositions)) {
    const seenUnits = new Set();
    for (const unitName of composition?.contractUnits ?? []) {
      if (seenUnits.has(unitName)) {
        failures.push(`sdkCompositions.${compositionName}: duplicate contract unit ${unitName}`);
        continue;
      }
      seenUnits.add(unitName);
      if (Object.hasOwn(compositions, unitName) && !Object.hasOwn(modules, unitName)) {
        failures.push(`sdkCompositions.${compositionName}: contract unit ${unitName} must reference modules only`);
      } else if (!Object.hasOwn(modules, unitName)) {
        failures.push(`sdkCompositions.${compositionName}: unknown contract unit ${unitName}`);
      }
    }
    if (composition?.staged === true) {
      if (!composition.family) failures.push(`sdkCompositions.${compositionName}.family: staged composition requires a family`);
      if (!composition.packageName) failures.push(`sdkCompositions.${compositionName}.packageName: staged composition requires a package name`);
    }
    if (composition?.packageName && composition.identity?.packageName !== composition.packageName) {
      failures.push(`sdkCompositions.${compositionName}.identity.packageName: must match packageName`);
    }
    if (composition?.identity && composition.identity.name !== compositionName) {
      failures.push(`sdkCompositions.${compositionName}.identity.name: must match composition name`);
    }
    if (composition?.sdkTargets && composition.sdkTargets.some((target) => !['ts', 'cpp_sdk'].includes(target))) {
      failures.push(`sdkCompositions.${compositionName}.sdkTargets: only active targets ts and cpp_sdk are allowed`);
    }
  }

  for (const profileName of activeProfiles ?? []) {
    const profile = compositions[profileName] ?? modules[profileName];
    if (!profile) {
      failures.push(`activeProfiles: unknown profile ${profileName}`);
      continue;
    }
    if (profile.staged === true) {
      failures.push(`activeProfiles: staged profile ${profileName} cannot be active by default`);
    }
  }

  const bindingKeys = new Set();
  for (const binding of registry?.familyValueBindings ?? []) {
    const key = `${binding.consumerUnit}:${binding.logicalType}`;
    if (bindingKeys.has(key)) failures.push(`familyValueBindings: duplicate binding ${key}`);
    bindingKeys.add(key);
    const owner = modules[binding.ownerUnit];
    const consumer = modules[binding.consumerUnit];
    if (!owner) failures.push(`familyValueBindings.${key}: unknown owner unit ${binding.ownerUnit}`);
    if (!consumer) failures.push(`familyValueBindings.${key}: unknown consumer unit ${binding.consumerUnit}`);
    if (binding.family !== owner?.family || binding.family !== consumer?.family) {
      failures.push(`familyValueBindings.${key}: family must match owner and consumer units`);
    }
    if (binding.exposure !== 'sdk_only') failures.push(`familyValueBindings.${key}: exposure must be sdk_only`);
    if (typeof binding.wireShapeDigest !== 'string' || !/^[a-f0-9]{64}$/.test(binding.wireShapeDigest)) {
      failures.push(`familyValueBindings.${key}: wireShapeDigest must be a lowercase SHA-256 hex string`);
    }
    const shape = registry?.familyValueShapes?.[binding.logicalType];
    if (!shape) {
      failures.push(`familyValueBindings.${key}: missing canonical familyValueShapes.${binding.logicalType}`);
    } else if (computeFamilyValueShapeDigest(shape) !== binding.wireShapeDigest) {
      failures.push(`familyValueBindings.${key}: wireShapeDigest does not match canonical wire shape`);
    }
    if (binding.wireType !== `${binding.logicalType}Wire`) {
      failures.push(`familyValueBindings.${key}: wireType must be the private ${binding.logicalType}Wire projection`);
    }
  }

  return failures;
}

// 对象键排序后再散列，确保不同运行时不会因插入顺序产生不同交付身份。
export function computeFamilyValueShapeDigest(shape) {
  const canonical = JSON.stringify(canonicalizeJsonValue(shape));
  return createHash('sha256').update(canonical).digest('hex');
}

function canonicalizeJsonValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeJsonValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, canonicalizeJsonValue(value[key])]),
  );
}
