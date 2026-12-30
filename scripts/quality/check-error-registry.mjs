#!/usr/bin/env node
// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics
// 错误码注册表强 SSOT 一致性门禁：从 ofsl/registry/modules.json 动态校验 ofsl/registry/errors.json。
// 校验要点：
// 1. global 段必须「按名 + 按码唯一」且与 Foundation IDL 的 globalErrors 全表逐项相等；
// 2. global/reserved 的 message 不得含换行（C API 错误消息为单行）；
// 3. errors.json.modules 每个模块段满足 base >= 1000、base % 1000 === 0、range === [-base, -(base + 999)]，且全段互不重叠；
// 4. 动态读取 modules.json（排除 foundation 与无本地错误码的独立/组合项，支持按 family 共享错误段如 network），
//    校验每个活跃模块的 IDL 本地错误码均落入所属 range 内且全局唯一；
// 5. reserved 段不得出现 accepted，保留码/退役段不得与现役活跃模块或 global 冲突。
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertNoFailures,
  deepEqual,
  readJson,
  uniqueValues,
} from '../lib/ofsl-contract-utils.mjs';

function rangesOverlap(aMin, aMax, bMin, bMax) {
  return Math.max(aMin, bMin) <= Math.min(aMax, bMax);
}

export function validateErrorRegistry({
  registry,
  modulesRegistry,
  foundationIdl,
  readIdl = (idlPath) => readJson(idlPath),
} = {}) {
  const failures = [];
  const expectedGlobal = foundationIdl?.contract?.globalErrors ?? [];
  const globalEntries = registry?.global ?? [];
  const globalNames = globalEntries.map((entry) => entry.name);
  const globalCodes = globalEntries.map((entry) => entry.code);
  if (!uniqueValues(globalNames)) {
    failures.push('global error names must be unique');
  }
  if (!uniqueValues(globalCodes)) {
    failures.push('global error codes must be unique');
  }
  const normalizeGlobal = (entries) => entries.map(({ name, code, message }) => ({ name, code, message }));
  if (!deepEqual(normalizeGlobal(globalEntries), normalizeGlobal(expectedGlobal))) {
    failures.push(`global errors must exactly match Foundation IDL: ${expectedGlobal.map(({ name, code }) => `${name}=${code}`).join(', ')}`);
  }

  for (const entry of [...globalEntries, ...(registry?.reserved ?? [])]) {
    if (/\r|\n/.test(entry.message ?? '')) {
      failures.push(`${entry.name}: message must not contain line breaks`);
    }
  }

  const errorModules = registry?.modules ?? {};
  const moduleSegments = [];
  const seenBases = new Map();
  for (const [segmentName, segment] of Object.entries(errorModules)) {
    const base = segment?.base;
    const range = segment?.range;
    if (!Number.isInteger(base) || base < 1000 || base % 1000 !== 0) {
      failures.push(`${segmentName}: base must be an integer >= 1000 and multiple of 1000, got ${base}`);
      continue;
    }
    const expectedRange = [-base, -(base + 999)];
    if (!deepEqual(range, expectedRange)) {
      failures.push(`${segmentName}: expected range=${expectedRange.join('..')}, got ${JSON.stringify(range)}`);
      continue;
    }
    if (seenBases.has(base)) {
      failures.push(`${segmentName}: base ${base} collides with ${seenBases.get(base)}`);
    } else {
      seenBases.set(base, segmentName);
    }
    moduleSegments.push({ name: segmentName, base, minCode: expectedRange[1], maxCode: expectedRange[0] });
  }

  for (let i = 0; i < moduleSegments.length; i += 1) {
    for (let j = i + 1; j < moduleSegments.length; j += 1) {
      const a = moduleSegments[i];
      const b = moduleSegments[j];
      if (rangesOverlap(a.minCode, a.maxCode, b.minCode, b.maxCode)) {
        failures.push(`module error ranges overlap: ${a.name} (${a.maxCode}..${a.minCode}) vs ${b.name} (${b.maxCode}..${b.minCode})`);
      }
    }
  }

  const ssotModules = modulesRegistry?.modules ?? {};
  const activeFamilies = new Set(
    Object.values(ssotModules)
      .map((entry) => entry?.family)
      .filter((family) => typeof family === 'string' && family.length > 0),
  );
  for (const segmentName of Object.keys(errorModules)) {
    if (!Object.hasOwn(ssotModules, segmentName) && !activeFamilies.has(segmentName)) {
      failures.push(`errors.json modules.${segmentName}: not declared in modules.json modules or active families`);
    }
  }

  const globalCodeSet = new Set(globalCodes);
  const globalNameSet = new Set(globalNames);
  const seenModuleErrorCodes = new Map();
  const seenStandaloneNames = new Map();

  for (const [moduleName, moduleMeta] of Object.entries(ssotModules)) {
    if (moduleMeta?.contractKind === 'foundation') {
      continue;
    }
    const idl = moduleMeta?.idl ? readIdl(moduleMeta.idl) : null;
    const localErrors = idl?.errors?.values ?? [];
    const ownerName = Object.hasOwn(errorModules, moduleName)
      ? moduleName
      : (moduleMeta?.family && Object.hasOwn(errorModules, moduleMeta.family) ? moduleMeta.family : null);

    if (!ownerName) {
      if (localErrors.length > 0) {
        failures.push(`missing error registry segment for ${moduleName} (declares ${localErrors.length} local errors)`);
      }
      continue;
    }

    const segment = errorModules[ownerName];
    if (!Number.isInteger(segment?.base) || !Array.isArray(segment?.range)) {
      continue;
    }
    const rangeMax = segment.range[0];
    const rangeMin = segment.range[1];
    const isSharedFamily = ownerName !== moduleName;
    const seenLocalNames = new Set();
    const seenLocalValues = new Set();

    for (const err of localErrors) {
      if (typeof err?.name !== 'string' || !Number.isInteger(err?.value)) {
        failures.push(`${moduleName}: invalid local error entry in IDL`);
        continue;
      }
      if (seenLocalNames.has(err.name)) {
        failures.push(`${moduleName}: duplicate local error name ${err.name}`);
      }
      seenLocalNames.add(err.name);
      if (seenLocalValues.has(err.value)) {
        failures.push(`${moduleName}: duplicate local error value ${err.value}`);
      }
      seenLocalValues.add(err.value);

      const code = -(segment.base + err.value);
      if (code > rangeMax || code < rangeMin) {
        failures.push(`${moduleName}.${err.name}: computed code ${code} outside range [${rangeMax}, ${rangeMin}]`);
      }
      if (globalCodeSet.has(code)) {
        failures.push(`${moduleName}.${err.name}: code ${code} collides with global error`);
      }
      if (!isSharedFamily) {
        const canonicalName = `OFSN_${moduleName.toUpperCase()}_ERR_${err.name}`;
        if (globalNameSet.has(canonicalName) || seenStandaloneNames.has(canonicalName)) {
          failures.push(`${moduleName}.${err.name}: error symbol ${canonicalName} is not unique`);
        } else {
          seenStandaloneNames.set(canonicalName, moduleName);
        }
        if (seenModuleErrorCodes.has(code) && seenModuleErrorCodes.get(code) !== moduleName) {
          failures.push(`${moduleName}.${err.name}: code ${code} collides with ${seenModuleErrorCodes.get(code)}`);
        } else {
          seenModuleErrorCodes.set(code, moduleName);
        }
      }
    }
  }

  for (const entry of registry?.reserved ?? []) {
    if (entry.status === 'accepted') {
      failures.push(`${entry.name}: accepted reserved code must be promoted to global`);
    }
    if (globalNameSet.has(entry.name)) {
      failures.push(`${entry.name}: reserved name collides with global error`);
    }
    if (Number.isInteger(entry.code)) {
      if (globalCodeSet.has(entry.code)) {
        failures.push(`${entry.name}: reserved code ${entry.code} collides with global error`);
      }
      if (entry.code > -9 || entry.code < -998) {
        const conflict = moduleSegments.find((seg) => entry.code <= seg.maxCode && entry.code >= seg.minCode);
        if (conflict) {
          failures.push(`${entry.name}: reserved code ${entry.code} conflicts with active module ${conflict.name}`);
        } else if (entry.code > -1000) {
          failures.push(`${entry.name}: reserved global code must be in -9..-998`);
        }
      }
    }
    if (Array.isArray(entry.range) && entry.range.length === 2) {
      const [rMax, rMin] = entry.range;
      for (const seg of moduleSegments) {
        if (rangesOverlap(rMin, rMax, seg.minCode, seg.maxCode)) {
          failures.push(`${entry.name}: reserved range ${rMax}..${rMin} conflicts with active module ${seg.name}`);
        }
      }
    }
  }

  return failures;
}

function main() {
  const registry = readJson('ofsl/registry/errors.json');
  const modulesRegistry = readJson('ofsl/registry/modules.json');
  const foundationIdl = readJson('ofsl/idl/foundation/foundation.json');
  const failures = validateErrorRegistry({ registry, modulesRegistry, foundationIdl });
  assertNoFailures(
    failures,
    `error registry verified dynamically against modules.json (${Object.keys(registry.modules ?? {}).length} segments)`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
