#!/usr/bin/env node
// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics
// 安全限额 SSOT 投影生成器：从 ofsl/registry/security-limits.json 确定性生成
// cpp/runtime/ofsn_security_limits.h 与 packages/ofsl-runtime/src/securityLimits.ts。
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { repoRoot } from '../lib/ofsl-contract-utils.mjs';

export const SECURITY_LIMITS_REGISTRY_PATH = 'ofsl/registry/security-limits.json';
export const CPP_SECURITY_LIMITS_PATH = 'cpp/runtime/ofsn_security_limits.h';
export const TS_SECURITY_LIMITS_PATH = 'packages/ofsl-runtime/src/securityLimits.ts';

function toUpperSnake(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .toUpperCase();
}

function toPascalCase(name) {
  return String(name)
    .split(/[^a-zA-Z0-9]+|(?=[A-Z])/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
}

function emitValueMacros(prefix, pascalPrefix, value, suffixUpper, suffixPascal, macros, constexprs) {
  if (typeof value === 'number') {
    const macroName = `OFSN_LIMIT_${prefix}_${suffixUpper}`;
    macros.push(`#define ${macroName} ${Math.trunc(value)}ULL`);
    constexprs.push(`inline constexpr std::uint64_t k${pascalPrefix}${suffixPascal} = ${macroName};`);
    return;
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [tierKey, tierValue] of Object.entries(value)) {
      if (typeof tierValue !== 'number') continue;
      const tierUpper = toUpperSnake(tierKey);
      const tierPascal = toPascalCase(tierKey);
      const macroName = `OFSN_LIMIT_${prefix}_${tierUpper}_${suffixUpper}`;
      macros.push(`#define ${macroName} ${Math.trunc(tierValue)}ULL`);
      constexprs.push(`inline constexpr std::uint64_t k${pascalPrefix}${tierPascal}${suffixPascal} = ${macroName};`);
    }
  }
}

export function buildCppSecurityLimitsHeader(registry) {
  const macros = [];
  const constexprs = [];

  for (const entry of registry.limits ?? []) {
    const upperKey = toUpperSnake(entry.key);
    const pascalKey = toPascalCase(entry.key);

    if (entry.hardMin !== undefined) {
      emitValueMacros(upperKey, pascalKey, entry.hardMin, 'HARD_MIN', 'HardMin', macros, constexprs);
    }
    emitValueMacros(upperKey, pascalKey, entry.default, 'DEFAULT', 'Default', macros, constexprs);

    if (entry.key === 'allocSingleMaxBytes' && entry.hardMax && typeof entry.hardMax === 'object') {
      const wasmVal = Math.trunc(entry.hardMax.wasm32);
      const nativeVal = Math.trunc(entry.hardMax.native);
      macros.push(`#define OFSN_LIMIT_${upperKey}_HARD_MAX_WASM32 ${wasmVal}ULL`);
      macros.push(`#define OFSN_LIMIT_${upperKey}_HARD_MAX_NATIVE ${nativeVal}ULL`);
      macros.push('#if defined(__wasm__) || defined(__EMSCRIPTEN__)');
      macros.push(`#define OFSN_LIMIT_${upperKey}_HARD_MAX OFSN_LIMIT_${upperKey}_HARD_MAX_WASM32`);
      macros.push('#else');
      macros.push(`#define OFSN_LIMIT_${upperKey}_HARD_MAX OFSN_LIMIT_${upperKey}_HARD_MAX_NATIVE`);
      macros.push('#endif');
      constexprs.push(`inline constexpr std::uint64_t k${pascalKey}HardMaxWasm32 = OFSN_LIMIT_${upperKey}_HARD_MAX_WASM32;`);
      constexprs.push(`inline constexpr std::uint64_t k${pascalKey}HardMaxNative = OFSN_LIMIT_${upperKey}_HARD_MAX_NATIVE;`);
      constexprs.push(`inline constexpr std::uint64_t k${pascalKey}HardMax = OFSN_LIMIT_${upperKey}_HARD_MAX;`);
    } else {
      emitValueMacros(upperKey, pascalKey, entry.hardMax, 'HARD_MAX', 'HardMax', macros, constexprs);
    }

    if (entry.windowMs !== undefined) {
      const macroName = `OFSN_LIMIT_${upperKey}_WINDOW_MS`;
      macros.push(`#define ${macroName} ${Math.trunc(entry.windowMs)}ULL`);
      constexprs.push(`inline constexpr std::uint64_t k${pascalKey}WindowMs = ${macroName};`);
    }
    if (entry.ratioThresholdBytes !== undefined) {
      const macroName = `OFSN_LIMIT_${upperKey}_RATIO_THRESHOLD_BYTES`;
      macros.push(`#define ${macroName} ${Math.trunc(entry.ratioThresholdBytes)}ULL`);
      constexprs.push(`inline constexpr std::uint64_t k${pascalKey}RatioThresholdBytes = ${macroName};`);
    }
    if (entry.tiers && typeof entry.tiers === 'object') {
      for (const [tierKey, tierValue] of Object.entries(entry.tiers)) {
        if (tierValue && typeof tierValue === 'object' && !Array.isArray(tierValue)) {
          for (const [subKey, subValue] of Object.entries(tierValue)) {
            if (typeof subValue !== 'number') continue;
            const macroName = `OFSN_LIMIT_${upperKey}_${toUpperSnake(tierKey)}_${toUpperSnake(subKey)}`;
            macros.push(`#define ${macroName} ${Math.trunc(subValue)}ULL`);
            constexprs.push(`inline constexpr std::uint64_t k${pascalKey}${toPascalCase(tierKey)}${toPascalCase(subKey)} = ${macroName};`);
          }
        }
      }
    }
  }

  return [
    '// 由 scripts/quality/sync-security-limits.mjs 从 ofsl/registry/security-limits.json 自动生成，禁止手工编辑',
    '// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics',
    '#ifndef OFSN_SECURITY_LIMITS_H',
    '#define OFSN_SECURITY_LIMITS_H',
    '',
    ...macros,
    '',
    '#ifdef __cplusplus',
    '#include <cstdint>',
    '',
    'namespace ofsl::runtime::limits {',
    '',
    ...constexprs,
    '',
    '}  // namespace ofsl::runtime::limits',
    '#endif',
    '',
    '#endif',
    '',
  ].join('\n');
}

function formatTsValue(value, indent) {
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return String(value);
  }
  if (typeof value === 'string') {
    return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
  }
  if (Array.isArray(value)) {
    return `Object.freeze([${value.map((item) => formatTsValue(item, indent)).join(', ')}] as const)`;
  }
  const pad = ' '.repeat(indent + 2);
  const closePad = ' '.repeat(indent);
  const lines = Object.entries(value).map(([k, v]) => `${pad}${k}: ${formatTsValue(v, indent + 2)},`);
  return `Object.freeze({\n${lines.join('\n')}\n${closePad}} as const)`;
}

export function buildTsSecurityLimitsModule(registry) {
  const entries = (registry.limits ?? []).map((entry) => {
    const fields = [
      `    unit: ${formatTsValue(entry.unit, 4)},`,
      `    scope: ${formatTsValue(entry.scope, 4)},`,
      ...(entry.hardMin !== undefined ? [`    hardMin: ${formatTsValue(entry.hardMin, 4)},`] : []),
      `    default: ${formatTsValue(entry.default, 4)},`,
      `    hardMax: ${formatTsValue(entry.hardMax, 4)},`,
      ...(entry.windowMs !== undefined ? [`    windowMs: ${formatTsValue(entry.windowMs, 4)},`] : []),
      ...(entry.ratioThresholdBytes !== undefined ? [`    ratioThresholdBytes: ${formatTsValue(entry.ratioThresholdBytes, 4)},`] : []),
      ...(entry.tiers !== undefined ? [`    tiers: ${formatTsValue(entry.tiers, 4)},`] : []),
      `    modules: ${formatTsValue(entry.modules, 4)},`,
    ];
    return `  ${entry.key}: Object.freeze({\n${fields.join('\n')}\n  } as const),`;
  });

  return [
    '// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics',
    '// 由 scripts/quality/sync-security-limits.mjs 从 ofsl/registry/security-limits.json 自动生成，禁止手工编辑。',
    '',
    'export const OFSL_SECURITY_LIMITS = Object.freeze({',
    ...entries,
    '} as const);',
    '',
    'export type OfslSecurityLimitKey = keyof typeof OFSL_SECURITY_LIMITS;',
    'export type OfslSecurityLimitEntry = (typeof OFSL_SECURITY_LIMITS)[OfslSecurityLimitKey];',
    '',
  ].join('\n');
}

export function syncSecurityLimits({ root = repoRoot, write = false } = {}) {
  const registryAbs = resolve(root, SECURITY_LIMITS_REGISTRY_PATH);
  const registry = JSON.parse(readFileSync(registryAbs, 'utf8'));
  const targets = [
    { path: CPP_SECURITY_LIMITS_PATH, content: buildCppSecurityLimitsHeader(registry) },
    { path: TS_SECURITY_LIMITS_PATH, content: buildTsSecurityLimitsModule(registry) },
  ];
  const drifted = [];
  for (const target of targets) {
    const abs = resolve(root, target.path);
    let existing = '';
    try {
      existing = readFileSync(abs, 'utf8');
    } catch {
      // 文件不存在视为漂移。
    }
    if (existing !== target.content) {
      if (write) {
        writeFileSync(abs, target.content, 'utf8');
      } else {
        drifted.push(target.path);
      }
    }
  }
  return { ok: drifted.length === 0, drifted, targets };
}

function main() {
  const write = process.argv.includes('--write');
  const check = process.argv.includes('--check');
  if (write && check) {
    console.error('[OFSL security-limits] --write 与 --check 不能同时指定');
    process.exit(1);
  }
  const result = syncSecurityLimits({ write });
  if (!result.ok) {
    for (const file of result.drifted) {
      console.error(`[OFSL security-limits] ${file}: 与 ${SECURITY_LIMITS_REGISTRY_PATH} 不一致`);
    }
    process.exit(1);
  }
  console.log(`[OFSL security-limits] ${write ? '已同步' : '检查通过'}：${CPP_SECURITY_LIMITS_PATH}, ${TS_SECURITY_LIMITS_PATH}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
