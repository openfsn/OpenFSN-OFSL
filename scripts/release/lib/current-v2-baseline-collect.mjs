import { isAbsolute, relative, resolve } from 'node:path';
import { pathsOverlap } from '@openfsn/package-config/internal';
import { loadModulesRegistry } from '../../generator/load-sdk-targets.mjs';
import { NATIVE_OUTPUT_TARGETS } from '../../native/native-artifact-specs.mjs';
import { resolveReleaseArtifactPath } from './ofsl-release-layout.mjs';
import {
  isEmscriptenBaseFunctionExport, normalizeWasmExportName, parseCApiConstants, parseCApiSymbols,
  parseWasmBinaryFunctionExports, parseWasmExports, readBinary, readText, repoRoot,
} from './release-utils.mjs';

export function currentV2ProfileUnits(profile, { rootDir = repoRoot } = {}) {
  const registry = loadModulesRegistry({ rootDir });
  if (typeof profile !== 'string' || !registry.activeProfiles?.includes(profile)) {
    throw new Error(`V2 baseline profile 不属于 active registry：${profile}`);
  }
  const units = registry.sdkCompositions?.[profile]?.contractUnits ?? [profile];
  if (!Array.isArray(units) || units.length === 0 || new Set(units).size !== units.length
      || units.some((unit) => !/^[a-z][a-z0-9_]*$/u.test(unit) || !registry.modules?.[unit])) {
    throw new Error(`V2 baseline profile unit 集合无效：${profile}`);
  }
  return [...units];
}

export function currentV2UnitSourcePaths(unit) {
  if (!/^[a-z][a-z0-9_]*$/u.test(unit ?? '')) throw new Error('V2 unit 名称无效');
  const headers = unit === 'foundation'
    ? ['cpp/runtime/ofsn_alloc.h', 'cpp/runtime/ofsn_random.h', 'cpp/runtime/ofsn_status.h', 'cpp/runtime/ofsn_abi.h']
    : [`cpp/c_api/ofsn_${unit}.h`];
  return {
    dsl: `ofsl/dsl/modules/${unit}/${unit}.ofsl.ts`,
    ir: `ofsl/ir/${unit}/${unit}.ir.json`,
    idl: `ofsl/idl/${unit}/${unit}.json`,
    headers,
    wasmExports: `dist/wasm/${unit}/exports.cmake`,
    wasmBinary: `dist/wasm/${unit}/${unit}.wasm`,
  };
}

export function resolveBaselineWasmLayout({ layout, wasmLayout, rootDir }) {
  const paths = layout?.paths ?? layout;
  if (!paths || !isAbsolute(paths.sourceRoot ?? '') || relative(rootDir, paths.sourceRoot)
      || paths.mode !== 'release' || !paths.candidateId) {
    throw new Error('V2 baseline 必须绑定同一 Source 的 release layout 和 candidateId');
  }
  if (paths.outputTarget === 'web' || (paths.historicalReadOnly && paths.outputTarget === undefined)) {
    if (wasmLayout) throw new Error('Web 或历史合并布局已有自身 WASM，禁止额外绑定 Web 候选');
    return layout;
  }
  if (!NATIVE_OUTPUT_TARGETS.includes(paths.outputTarget) || paths.historicalReadOnly) {
    throw new Error('V2 baseline 只接受 Web 或 Native 发布目标');
  }
  const web = wasmLayout?.paths ?? wasmLayout;
  if (!web || web.outputTarget !== 'web' || web.historicalReadOnly) {
    throw new Error('当前 V2 Native baseline 必须显式绑定独立 Web 候选');
  }
  if (!isAbsolute(web.sourceRoot ?? '') || relative(rootDir, web.sourceRoot)
      || web.version !== paths.version || web.mode !== 'release' || !web.candidateId) {
    throw new Error('Native 与 Web baseline 必须使用同一 Source 和版本的 release 候选');
  }
  if (!isAbsolute(web.outputBaseRoot ?? '') || !isAbsolute(paths.outputBaseRoot ?? '')
      || pathsOverlap(paths.outputBaseRoot, web.outputBaseRoot)) {
    throw new Error('Native 与 Web baseline 必须使用独立输出根');
  }
  return wasmLayout;
}

export function baselineWasmPath(layout, logicalPath) {
  const paths = layout.paths ?? layout;
  return relative(paths.outputBaseRoot, resolveReleaseArtifactPath(logicalPath, {
    sourceRoot: paths.sourceRoot, layout,
  })).replaceAll('\\', '/');
}

// 逐单元投影与原始 WASM 的实物核验供采集和只读复核共用。
export function projectCurrentV2Unit(unit, { idl, headers, exportsText, binary }) {
  const paths = currentV2UnitSourcePaths(unit);
  const declared = parseWasmExports(exportsText).map(normalizeWasmExportName)
    .filter((name) => name.startsWith('ofsn_') || name === 'malloc' || name === 'free');
  const declaredSet = new Set(declared);
  if (declared.length === 0 || declaredSet.size !== declared.length) {
    throw new Error(`V2 WASM exports 为空或重复：${paths.wasmExports}`);
  }
  const actual = parseWasmBinaryFunctionExports(binary);
  const actualSet = new Set(actual);
  const missing = declared.filter((name) => !actualSet.has(name));
  const unexpected = actual.filter((name) => !declaredSet.has(name) && !isEmscriptenBaseFunctionExport(name));
  if (missing.length || unexpected.length) {
    throw new Error(`V2 WASM binary 与 exports 不一致：${paths.wasmBinary}，missing=${missing.join(',')}，unexpected=${unexpected.join(',')}`);
  }
  if (idl.module !== unit || !String(idl.idlVersion ?? '').startsWith('2.')) {
    throw new Error(`V2 IDL unit 或版本不匹配：${paths.idl}`);
  }
  return {
    idl,
    capiSymbols: { module: unit, header: paths.headers.join(','), symbols: headers.flatMap(parseCApiSymbols), constants: headers.flatMap(parseCApiConstants) },
    wasmExports: { module: unit, source: paths.wasmExports, exports: declared.filter((name) => name.startsWith('ofsn_')) },
  };
}

export function collectCurrentV2Unit({ unit, layout, wasmLayout, rootDir = repoRoot } = {}) {
  const sourceRoot = resolve(rootDir);
  const wasm = resolveBaselineWasmLayout({ layout, wasmLayout, rootDir: sourceRoot });
  const registry = loadModulesRegistry({ rootDir: sourceRoot });
  const units = registry.activeProfiles.flatMap((profile) => registry.sdkCompositions?.[profile]?.contractUnits ?? [profile]);
  if (!units.includes(unit)) throw new Error(`V2 baseline unit 不属于 active profile：${unit}`);
  const paths = currentV2UnitSourcePaths(unit);
  const sourceText = (path) => readText(path, { rootDir: sourceRoot });
  const outputRoot = (wasm.paths ?? wasm).outputBaseRoot;
  return projectCurrentV2Unit(unit, {
    idl: JSON.parse(sourceText(paths.idl)), headers: paths.headers.map(sourceText),
    exportsText: readText(baselineWasmPath(wasm, paths.wasmExports), { rootDir: outputRoot }),
    binary: readBinary(baselineWasmPath(wasm, paths.wasmBinary), { rootDir: outputRoot }),
  });
}
