#!/usr/bin/env node
// release baseline diff：对上一发布版本做 add-only 比较，输出 breaking 判定。
// 规则（META-Governance-Release §6.3）：IDL errors.values / services.functions / types 与
// C API symbols / WASM exports 只允许末尾追加；删除 / 改签名 / 改顺序 / 缺符号均 breaking。
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { collectCurrentAbi, collectCurrentIdl } from './extract-baseline.mjs';
import { normalizeWasmExportName, readText, repoRoot, sortKeysDeep } from './lib/release-utils.mjs';
import {
  DEFAULT_RELEASE_MODULE,
  assertSupportedReleaseModule,
  expectedReleaseVersion,
  parseReleaseModule,
} from './module-profiles.mjs';

function requiredBaselinePaths(moduleName) {
  const canonicalModuleName = assertSupportedReleaseModule(moduleName);
  return [
    `idl/<version>/${canonicalModuleName}.json`,
    `abi/<version>/${canonicalModuleName}/c_api_symbols.json`,
    `abi/<version>/${canonicalModuleName}/wasm_exports.json`,
  ];
}

function readBaselineJson(version, relative) {
  const path = `baseline/${relative.replace('<version>', version)}`;
  return JSON.parse(readText(path));
}

function repoFileExists(relativePath) {
  return existsSync(resolve(repoRoot, relativePath));
}

function inspectBaselineVersion(version, moduleName, fileExistsFn = repoFileExists) {
  const paths = requiredBaselinePaths(moduleName)
    .map((relative) => `baseline/${relative.replace('<version>', version)}`);
  const present = paths.filter((path) => fileExistsFn(path));
  return { paths, present, complete: present.length === paths.length };
}

export function listBaselineVersions(
  moduleName,
  { fileExistsFn = repoFileExists, readDirectoryFn = readdirSync } = {},
) {
  assertSupportedReleaseModule(moduleName);
  const versionNames = new Set();
  try {
    for (const root of ['baseline/idl', 'baseline/abi']) {
      const entries = readDirectoryFn(resolve(repoRoot, root), { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) versionNames.add(entry.name);
      }
    }
  } catch {
    throw new Error(`无法读取 ${moduleName} baseline 目录`);
  }
  return [...versionNames]
    .filter((version) => {
      const status = inspectBaselineVersion(version, moduleName, fileExistsFn);
      if (status.present.length > 0 && !status.complete) {
        const missing = status.paths.filter((path) => !status.present.includes(path));
        throw new Error(`baseline ${version} 不完整：${missing.join(', ')}`);
      }
      return status.complete;
    })
    .sort();
}

export function assertBaselineSelection(
  fromVersion,
  {
    moduleName = DEFAULT_RELEASE_MODULE,
    fileExistsFn = repoFileExists,
    readDirectoryFn = readdirSync,
    version = null,
  } = {},
) {
  if (isCurrentV2Release(version)) {
    const canonicalModuleName = assertSupportedReleaseModule(moduleName);
    const profile = canonicalModuleName === 'foundation' ? 'ofstd' : canonicalModuleName;
    if (!isCurrentV2Release(fromVersion) || fromVersion === version) {
      throw new Error('当前 V2 必须显式选择不同版本的正式 V2 baseline，禁止自动首发或沿用 V1');
    }
    const recordPath = `baseline/release/${fromVersion}/${profile}/baseline-record.json`;
    if (!fileExistsFn(recordPath)) throw new Error(`正式 V2 baseline record 缺失：${recordPath}`);
    return { againstVersion: fromVersion, firstRelease: false, recordPath };
  }
  const versions = listBaselineVersions(moduleName, { fileExistsFn, readDirectoryFn });
  if (!fromVersion || fromVersion === 'none') {
    if (versions.length > 0) {
      throw new Error(`已有 ${moduleName} 受管 baseline（${versions.join(', ')}），必须显式提供 --against=<version>`);
    }
    return { againstVersion: 'none', firstRelease: true };
  }

  const status = inspectBaselineVersion(fromVersion, moduleName, fileExistsFn);
  if (!status.complete) {
    const prefix = status.present.length > 0 ? '不完整' : '不存在或不完整';
    const missing = status.paths.filter((path) => !status.present.includes(path));
    throw new Error(`baseline ${fromVersion} ${prefix}：${missing.join(', ')}`);
  }
  return { againstVersion: fromVersion, firstRelease: false };
}

// 2.0.0 是受保护的旧迁移候选；其余当前 V2 release 必须进入新记录链。
export function isCurrentV2Release(version) {
  return typeof version === 'string' && /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(version)
    && Number(version.split('.')[0]) >= 2 && version !== '2.0.0';
}

// 数组前缀 add-only 校验：current 必须以 baseline 为前缀（逐项深等），否则 breaking。
function prefixAddOnly(baseline, current, label, code, findings) {
  if (current.length < baseline.length) {
    findings.push({ code, message: `${label}: 条目数从 ${baseline.length} 减少到 ${current.length}（非 add-only）` });
    return;
  }
  for (let i = 0; i < baseline.length; i += 1) {
    if (JSON.stringify(baseline[i]) !== JSON.stringify(current[i])) {
      findings.push({ code, message: `${label}: 第 ${i + 1} 项被修改或重排（非 add-only）` });
    }
  }
}

const RELEASE_VERSION_CONSTANTS = Object.freeze({
  OFSN_ABI_VERSION_MAJOR: 'major',
  OFSN_ABI_VERSION_MINOR: 'minor',
  OFSN_ABI_VERSION_PATCH: 'patch',
  OFSN_OFSTD_VERSION_MAJOR: 'major',
  OFSN_OFSTD_VERSION_MINOR: 'minor',
  OFSN_OFSTD_VERSION_PATCH: 'patch',
});

// WHY：RFC-0013 / Plan 0024 的 repo-release-version-ssot 与 META-Acceptance
// policy/version-sync-all-locations 规定产品版本由唯一 repo-wide SemVer owner 派生；
// 版本 metadata 的值可随 release 演进，但其已发布常量名称和位置仍属于 ABI 序列，
// 所有其它常量继续保持逐项 deep add-only。
function parseExpectedVersion(expectedVersion) {
  if (typeof expectedVersion !== 'string') return null;
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(expectedVersion);
  if (!match) return null;
  return { major: match[1], minor: match[2], patch: match[3] };
}

function constantsAddOnly(baseline, current, label, code, findings, expectedVersion, moduleName) {
  const expectedParts = parseExpectedVersion(expectedVersion);
  if (current.length < baseline.length) {
    findings.push({ code, message: `${label}: 条目数从 ${baseline.length} 减少到 ${current.length}（非 add-only）` });
    return;
  }
  for (let i = 0; i < baseline.length; i += 1) {
    const baselineConstant = baseline[i];
    const currentConstant = current[i];
    const sameName = baselineConstant?.name === currentConstant?.name;
    const versionComponent = RELEASE_VERSION_CONSTANTS[currentConstant?.name];
    const versionValueMatches = versionComponent !== undefined
      && expectedParts !== null
      && currentConstant.value === expectedParts[versionComponent];
    const isVersionEntry = moduleName === 'foundation'
      && expectedParts !== null
      && sameName
      && versionComponent !== undefined;
    const versionMismatch = isVersionEntry && !versionValueMatches;
    if (!sameName || versionMismatch || (!isVersionEntry && JSON.stringify(baselineConstant) !== JSON.stringify(currentConstant))) {
      findings.push({ code, message: `${label}: 第 ${i + 1} 项被修改或重排（非 add-only）` });
    }
  }

  if (moduleName === 'foundation' && expectedParts !== null) {
    const baselineNames = new Set(baseline.map((constant) => constant?.name));
    for (const constant of current) {
      const versionComponent = RELEASE_VERSION_CONSTANTS[constant?.name];
      if (versionComponent !== undefined && !baselineNames.has(constant.name)
          && constant.value !== expectedParts[versionComponent]) {
        findings.push({ code, message: `${label}.${constant.name}: 当前值与 expectedVersion ${expectedVersion} 不一致` });
      }
    }
  }
}

// 函数 map add-only 校验：baseline 每个函数必须仍存在且签名深等；新增函数允许。
function functionsAddOnly(baselineFns, currentFns, types, serviceName, label, findings) {
  for (const [name, def] of Object.entries(baselineFns ?? {})) {
    if (!(name in (currentFns ?? {}))) {
      findings.push({ code: 'IDL_BREAKING_CHANGE', message: `${label}.${name}: 函数被删除` });
      continue;
    }
    if (JSON.stringify(def) !== JSON.stringify(currentFns[name])
        && !addsEquivalentLegacyResourceResult(def, currentFns[name], types, serviceName)) {
      findings.push({ code: 'IDL_BREAKING_CHANGE', message: `${label}.${name}: 函数签名/契约被修改` });
    }
  }
}

function addsEquivalentLegacyResourceResult(baselineFn, currentFn, types, serviceName) {
  if (baselineFn.resource_result !== undefined || currentFn.resource_result === undefined) return false;
  const { resource_result: resourceResult, ...currentWithoutResourceResult } = currentFn;
  if (JSON.stringify(baselineFn) !== JSON.stringify(currentWithoutResourceResult)) return false;
  const returnType = baselineFn.returns?.type;
  if (typeof returnType !== 'string' || resolveServiceType(types, serviceName, returnType)?.kind !== 'resource') return false;

  // 旧 IDL 缺字段时 lowering 以全部直接 resource 参数为依赖；仅允许补写完全等价的显式事实。
  const dependencies = (baselineFn.params ?? [])
    .filter((param) => resolveServiceType(types, serviceName, param.type?.type)?.kind === 'resource')
    .map((param) => param.name);
  const expected = dependencies.length > 0
    ? { relation: 'dependent', dependencies }
    : { relation: 'independent', dependencies: [] };
  return Object.keys(resourceResult).length === 2
    && resourceResult.relation === expected.relation
    && JSON.stringify(resourceResult.dependencies) === JSON.stringify(expected.dependencies);
}

function resolveServiceType(types, serviceName, typeName) {
  if (typeof typeName !== 'string') return undefined;
  const localPrefix = `${serviceName.slice(0, 1).toLowerCase()}${serviceName.slice(1)}.`;
  return types?.[typeName] ?? types?.[`${localPrefix}${typeName}`];
}

function compareTypeDefinitionAddOnly(baselineType, currentType, label, findings) {
  if (baselineType.kind !== currentType.kind) {
    findings.push({ code: 'IDL_BREAKING_CHANGE', message: `${label}: 类型定义被修改` });
    return;
  }
  if (baselineType.kind === 'struct') {
    const { fields: baselineFields, ...baselineStable } = baselineType;
    const { fields: currentFields, ...currentStable } = currentType;
    if (JSON.stringify(sortKeysDeep(baselineStable)) !== JSON.stringify(sortKeysDeep(currentStable))) {
      findings.push({ code: 'IDL_BREAKING_CHANGE', message: `${label}: 类型定义被修改` });
    }
    prefixAddOnly(baselineFields, currentFields, `${label}.fields`, 'IDL_BREAKING_CHANGE', findings);
    return;
  }
  if (baselineType.kind === 'enum') {
    const { values: baselineValues, ...baselineStable } = baselineType;
    const { values: currentValues, ...currentStable } = currentType;
    if (JSON.stringify(sortKeysDeep(baselineStable)) !== JSON.stringify(sortKeysDeep(currentStable))) {
      findings.push({ code: 'IDL_BREAKING_CHANGE', message: `${label}: 类型定义被修改` });
    }
    prefixAddOnly(baselineValues, currentValues, `${label}.values`, 'IDL_BREAKING_CHANGE', findings);
    return;
  }
  if (JSON.stringify(sortKeysDeep(baselineType)) !== JSON.stringify(sortKeysDeep(currentType))) {
    findings.push({ code: 'IDL_BREAKING_CHANGE', message: `${label}: 类型定义被修改` });
  }
}

export function diffIdl(baselineIdl, currentIdl, findings) {
  prefixAddOnly(
    baselineIdl.contract?.capabilities ?? [],
    currentIdl.contract?.capabilities ?? [],
    'idl.contract.capabilities',
    'IDL_BREAKING_CHANGE',
    findings,
  );
  prefixAddOnly(
    baselineIdl.contract?.globalSymbols ?? [],
    currentIdl.contract?.globalSymbols ?? [],
    'idl.contract.globalSymbols',
    'IDL_BREAKING_CHANGE',
    findings,
  );
  prefixAddOnly(
    baselineIdl.errors?.values ?? [],
    currentIdl.errors?.values ?? [],
    'idl.errors.values',
    'IDL_BREAKING_CHANGE',
    findings,
  );
  prefixAddOnly(
    baselineIdl.contract?.globalErrors ?? [],
    currentIdl.contract?.globalErrors ?? [],
    'idl.contract.globalErrors',
    'IDL_BREAKING_CHANGE',
    findings,
  );
  const baselineServices = baselineIdl.services ?? {};
  const currentServices = currentIdl.services ?? {};
  for (const [svc, def] of Object.entries(baselineServices)) {
    if (!(svc in currentServices)) {
      findings.push({ code: 'IDL_BREAKING_CHANGE', message: `idl.services.${svc}: service 被删除` });
      continue;
    }
    functionsAddOnly(
      def.functions,
      currentServices[svc].functions,
      baselineIdl.types ?? {},
      svc,
      `idl.services.${svc}.functions`,
      findings,
    );
  }
  for (const typeName of Object.keys(baselineIdl.types ?? {})) {
    if (!(typeName in (currentIdl.types ?? {}))) {
      findings.push({ code: 'IDL_BREAKING_CHANGE', message: `idl.types.${typeName}: 类型被删除` });
      continue;
    }
    compareTypeDefinitionAddOnly(
      baselineIdl.types[typeName],
      currentIdl.types[typeName],
      `idl.types.${typeName}`,
      findings,
    );
  }
}

export function diffAbi(baselineAbi, currentAbi, findings, { expectedVersion } = {}) {
  const moduleName = baselineAbi.capiSymbols?.module ?? currentAbi.capiSymbols?.module;
  if (moduleName === 'foundation' && expectedVersion === undefined) {
    findings.push({
      code: 'ABI_VERSION_EXPECTED_MISSING',
      message: 'foundation C ABI diff 必须显式提供 expectedVersion，禁止无 owner 的版本常量豁免',
    });
  } else if (moduleName === 'foundation' && parseExpectedVersion(expectedVersion) === null) {
    findings.push({
      code: 'ABI_VERSION_EXPECTED_INVALID',
      message: `foundation C ABI diff 的 expectedVersion 无效: ${expectedVersion ?? '[missing]'}`,
    });
  }
  prefixAddOnly(
    baselineAbi.capiSymbols.symbols,
    currentAbi.capiSymbols.symbols,
    'abi.c_api_symbols',
    'ABI_BREAKING_CHANGE',
    findings,
  );
  if (!Array.isArray(baselineAbi.capiSymbols.constants)) {
    findings.push({
      code: 'ABI_BASELINE_INCOMPLETE',
      message: 'abi.c_api_symbols.constants 缺失，不能按空数组继续 diff',
    });
  } else if (!Array.isArray(currentAbi.capiSymbols.constants)) {
    findings.push({
      code: 'ABI_INPUT_INCOMPLETE',
      message: '当前 C ABI constants 缺失，不能继续 diff',
    });
  } else {
    constantsAddOnly(
      baselineAbi.capiSymbols.constants,
      currentAbi.capiSymbols.constants,
      'abi.c_api_constants',
      'ABI_BREAKING_CHANGE',
      findings,
      expectedVersion,
      moduleName,
    );
  }
  prefixAddOnly(
    (baselineAbi.wasmExports.exports ?? [])
      .map(normalizeWasmExportName)
      .filter((name) => name.startsWith('ofsn_')),
    (currentAbi.wasmExports.exports ?? [])
      .map(normalizeWasmExportName)
      .filter((name) => name.startsWith('ofsn_')),
    'abi.wasm_exports',
    'ABI_BREAKING_CHANGE',
    findings,
  );
}

// 仅比较明确选定且完整的 V2 单元集合；缺基准或 unit 不允许降级成首发。
export function diffCurrentV2(baseline, current, { units, version } = {}) {
  if (!baseline || typeof baseline !== 'object' || !current || typeof current !== 'object') throw new Error('V2 baseline 或当前快照缺失');
  if (!Array.isArray(units) || units.length === 0 || new Set(units).size !== units.length) throw new Error('V2 baseline unit 集合无效');
  const findings = [];
  const expected = [...units].sort();
  for (const [label, value] of [['baseline', baseline], ['current', current]]) {
    const actual = Object.keys(value).sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected)) findings.push({ code: 'BASELINE_UNIT_MISMATCH', message: `${label} unit 集合不匹配：${actual.join(',')}` });
  }
  for (const unit of units) {
    const prior = baseline[unit];
    const next = current[unit];
    if (!prior || !next) {
      findings.push({ code: 'BASELINE_UNIT_MISSING', message: `${unit} baseline 或当前 unit 缺失` });
      continue;
    }
    if (prior.idl?.module !== unit || next.idl?.module !== unit || prior.capiSymbols?.module !== unit || next.capiSymbols?.module !== unit || prior.wasmExports?.module !== unit || next.wasmExports?.module !== unit) {
      findings.push({ code: 'BASELINE_UNIT_MISMATCH', message: `${unit} 单元身份不匹配` });
      continue;
    }
    compareV2Idl(prior.idl, next.idl, `idl.${unit}`, findings);
    diffCurrentV2Abi(prior, next, unit, version, findings);
  }
  return findings;
}

function diffCurrentV2Abi(prior, next, unit, version, findings) {
  const previousSymbols = prior.capiSymbols?.symbols;
  const currentSymbols = next.capiSymbols?.symbols;
  const previousConstants = prior.capiSymbols?.constants;
  const currentConstants = next.capiSymbols?.constants;
  const previousExports = prior.wasmExports?.exports;
  const currentExports = next.wasmExports?.exports;
  if (![previousSymbols, currentSymbols, previousConstants, currentConstants, previousExports, currentExports].every(Array.isArray)) {
    findings.push({ code: 'ABI_INPUT_INCOMPLETE', message: `${unit} C ABI 或 WASM 输入缺失` });
    return;
  }
  prefixAddOnly(previousSymbols, currentSymbols, `${unit}.abi.c_api_symbols`, 'ABI_BREAKING_CHANGE', findings);
  prefixAddOnly(previousExports, currentExports, `${unit}.abi.wasm_exports`, 'ABI_BREAKING_CHANGE', findings);
  const versionParts = parseExpectedVersion(version);
  if (unit === 'foundation' && !versionParts) findings.push({ code: 'ABI_VERSION_EXPECTED_INVALID', message: '当前 V2 OFSTD suite 版本无效' });
  if (currentConstants.length < previousConstants.length) {
    findings.push({ code: 'ABI_BREAKING_CHANGE', message: `${unit}.abi.c_api_constants: 常量被删除` });
    return;
  }
  const suiteComponents = { OFSN_OFSTD_VERSION_MAJOR: 'major', OFSN_OFSTD_VERSION_MINOR: 'minor', OFSN_OFSTD_VERSION_PATCH: 'patch' };
  for (let index = 0; index < currentConstants.length; index += 1) {
    const oldValue = previousConstants[index];
    const newValue = currentConstants[index];
    const component = unit === 'foundation' ? suiteComponents[newValue?.name] : undefined;
    const invalidVersion = component && versionParts && newValue.value !== versionParts[component];
    if (invalidVersion || (oldValue && (oldValue.name !== newValue?.name || (!component && JSON.stringify(oldValue) !== JSON.stringify(newValue))))) {
      findings.push({ code: 'ABI_BREAKING_CHANGE', message: `${unit}.abi.c_api_constants: 第 ${index + 1} 项被修改或重排` });
    }
  }
}

function compareV2Idl(previous, current, path, findings) {
  if (Array.isArray(previous)) {
    if (!Array.isArray(current)) {
      findings.push({ code: 'IDL_BREAKING_CHANGE', message: `${path}: 数组缺失` });
    } else {
      prefixAddOnly(previous, current, path, 'IDL_BREAKING_CHANGE', findings);
    }
    return;
  }
  if (previous && typeof previous === 'object') {
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      findings.push({ code: 'IDL_BREAKING_CHANGE', message: `${path}: 对象缺失` });
      return;
    }
    for (const [key, value] of Object.entries(previous)) {
      if (!Object.hasOwn(current, key)) findings.push({ code: 'IDL_BREAKING_CHANGE', message: `${path}.${key}: 字段被删除` });
      else compareV2Idl(value, current[key], `${path}.${key}`, findings);
    }
    return;
  }
  if (previous !== current) findings.push({ code: 'IDL_BREAKING_CHANGE', message: `${path}: 值被修改` });
}

// 对 fromVersion baseline 做 diff；仓内已有 baseline 时禁止遗漏或拼错版本后降级为首发。
export function diffAgainst(fromVersion, { moduleName = DEFAULT_RELEASE_MODULE, layout = null } = {}) {
  const canonicalModuleName = assertSupportedReleaseModule(moduleName);
  const selection = assertBaselineSelection(fromVersion, { moduleName: canonicalModuleName });
  if (selection.firstRelease) {
    collectCurrentIdl({ moduleName: canonicalModuleName });
    collectCurrentAbi({ moduleName: canonicalModuleName, layout });
    return { ...selection, findings: [] };
  }
  const findings = [];
  const baselineIdl = readBaselineJson(fromVersion, `idl/<version>/${canonicalModuleName}.json`);
  const baselineAbi = {
    capiSymbols: readBaselineJson(fromVersion, `abi/<version>/${canonicalModuleName}/c_api_symbols.json`),
    wasmExports: readBaselineJson(fromVersion, `abi/<version>/${canonicalModuleName}/wasm_exports.json`),
  };
  diffIdl(baselineIdl, collectCurrentIdl({ moduleName: canonicalModuleName }), findings);
  diffAbi(
    baselineAbi,
    collectCurrentAbi({ moduleName: canonicalModuleName, layout }),
    findings,
    { expectedVersion: expectedReleaseVersion(canonicalModuleName) },
  );
  return { ...selection, findings };
}

function main() {
  const args = process.argv.slice(2);
  const fromVersion = args.find((arg) => !arg.startsWith('--')) ?? 'none';
  const moduleName = parseReleaseModule(args);
  const result = diffAgainst(fromVersion, { moduleName });
  if (result.firstRelease) {
    console.log('[diff:release] 无上一 baseline，按首发处理（无可比项）');
    return;
  }
  if (result.findings.length === 0) {
    console.log(`[diff:release] 对 ${result.againstVersion} 为 add-only，无 breaking`);
    return;
  }
  for (const finding of result.findings) {
    console.error(`[diff:release] ${finding.code}: ${finding.message}`);
  }
  process.exit(1);
}

if (process.argv[1]?.endsWith('diff-baseline.mjs')) {
  main();
}
