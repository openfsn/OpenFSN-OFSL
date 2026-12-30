#!/usr/bin/env node
// release baseline 抽取：把当前 IDL / C API symbols / WASM exports 冻结为指定版本的 baseline。
// 产物：baseline/idl/<version>/<module>.json、baseline/abi/<version>/<module>/c_api_symbols.json、
//       baseline/abi/<version>/<module>/wasm_exports.json。仅由 release workflow 调用；
// 普通 PR 改动 baseline/** 须按 META-Governance-Release §12 标记高风险。
import { isAbsolute, relative, resolve, sep } from 'node:path';
import {
  assertManagedPath,
  assertSafePathForWrite,
  fileExists,
  normalizeWasmExportName,
  isEmscriptenBaseFunctionExport,
  parseCApiConstants,
  parseCApiSymbols,
  parseWasmBinaryFunctionExports,
  parseWasmExports,
  readBinary,
  readText,
  assertReleaseVersion,
  writeCanonicalJson,
  repoRoot,
} from './lib/release-utils.mjs';
import { DEFAULT_RELEASE_MODULE, assertSupportedReleaseModule, ofstdReleaseUnits, parseReleaseModule } from './module-profiles.mjs';
import { loadModulesRegistry, resolveModuleBinaryUnit } from '../generator/load-sdk-targets.mjs';
import { resolveReleaseArtifactPath } from './lib/ofsl-release-layout.mjs';
import { isOrdinaryV2ReleaseVersion } from './lib/release-version-classification.mjs';
import {
  collectApprovedInitialReference, readApprovedInitialReference, verifyInitialReferenceReplay, verifyInitialReferenceReview,
} from './lib/current-v2-initial-reference.mjs';

export { collectCurrentV2Unit } from './lib/current-v2-baseline-collect.mjs';

export function baselineSourcePaths(moduleName = DEFAULT_RELEASE_MODULE) {
  assertSupportedReleaseModule(moduleName);
  if (moduleName === 'foundation') {
    const units = ofstdReleaseUnits();
    return {
      idlSources: units.map((unit) => `ofsl/idl/${unit}/${unit}.json`),
      capiHeaders: [
        'cpp/runtime/ofsn_alloc.h',
        'cpp/runtime/ofsn_random.h',
        'cpp/runtime/ofsn_status.h',
        'cpp/runtime/ofsn_abi.h',
        ...units.slice(1).map((unit) => `cpp/c_api/ofsn_${unit}.h`),
      ],
      wasmExports: units.map((unit) => `dist/wasm/${unit}/exports.cmake`),
      wasmBinaries: units.map((unit) => `dist/wasm/${unit}/${unit}.wasm`),
    };
  }
  const registry = loadModulesRegistry();
  const composition = registry.sdkCompositions?.[moduleName] ?? null;
  if (composition) {
    const units = composition.contractUnits;
    const binaryUnits = [...new Set(units.map((unit) => resolveModuleBinaryUnit(unit, { registry })))];
    return {
      idlSources: units.map((unit) => `ofsl/idl/${unit}/${unit}.json`),
      capiHeaders: units.map((unit) => `cpp/c_api/ofsn_${unit}.h`),
      wasmExports: binaryUnits.map((unit) => `dist/wasm/${unit}/exports.cmake`),
      wasmBinaries: binaryUnits.map((unit) => `dist/wasm/${unit}/${unit}.wasm`),
    };
  }
  return {
    idlSources: [`ofsl/idl/${moduleName}/${moduleName}.json`],
    capiHeaders: [`cpp/c_api/ofsn_${moduleName}.h`],
    wasmExports: `dist/wasm/${moduleName}/exports.cmake`,
    wasmBinaries: `dist/wasm/${moduleName}/${moduleName}.wasm`,
  };
}

export function baselinePaths(version, moduleName) {
  assertSupportedReleaseModule(moduleName);
  return [
    `baseline/idl/${version}/${moduleName}.json`,
    `baseline/abi/${version}/${moduleName}/c_api_symbols.json`,
    `baseline/abi/${version}/${moduleName}/wasm_exports.json`,
  ];
}

export function assertBaselineWriteAllowed(
  version,
  { resetUnreleased = false, decisionRef = null, moduleName = DEFAULT_RELEASE_MODULE, candidateRoot = null } = {},
  fileExistsFn = fileExists,
) {
  if (moduleName === 'foundation' && isReleaseBaselineV1(version)) {
    if (!candidateRoot) {
      throw new Error('OFSTD 1.0.0 baseline 禁止 extract-baseline 直接写 formal baseline；必须由 promoteCandidateBaseline 唯一提升');
    }
    assertCandidateRoot(candidateRoot);
    return;
  }
  if (!baselinePaths(version, moduleName).some((path) => fileExistsFn(path))) {
    return;
  }
  if (!resetUnreleased) {
    throw new Error(
      `baseline ${version} 已存在；默认禁止覆盖。未发布版本须显式传入 --reset-unreleased --decision RFC-0011`,
    );
  }
  if (decisionRef !== 'RFC-0011') {
    throw new Error('覆盖未发布 baseline 必须引用决策：--decision RFC-0011');
  }
}

export function resolveBaselineExtractionRequest(args) {
  const version = args[0];
  if (!version) {
    throw new Error(
      'usage: node scripts/release/extract-baseline.mjs <version> [--reset-unreleased --decision RFC-0011]',
    );
  }
  assertReleaseVersion(version);
  const initialModes = ['--approved-initial-reference', '--readback-initial-reference'];
  const initialMode = initialModes.find((mode) => args.includes(mode));
  if (initialMode) return parseInitialReferenceRequest(args, initialMode);

  let resetUnreleased = false;
  let decisionRef = null;
  let candidateRoot = null;
  const moduleName = parseReleaseModule(args);
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--module') {
      index += 1;
      continue;
    }
    if (arg.startsWith('--module=')) {
      continue;
    }
    if (arg === '--reset-unreleased') {
      resetUnreleased = true;
      continue;
    }
    if (arg === '--decision') {
      decisionRef = args[index + 1] ?? null;
      index += 1;
      continue;
    }
    if (arg === '--candidate-root') {
      candidateRoot = args[index + 1] ?? null;
      index += 1;
      continue;
    }
    if (arg.startsWith('--candidate-root=')) {
      candidateRoot = arg.slice('--candidate-root='.length);
      continue;
    }
    throw new Error(`未知参数: ${arg}`);
  }

  if (resetUnreleased && decisionRef !== 'RFC-0011') {
    throw new Error('--reset-unreleased 必须同时传入 --decision RFC-0011');
  }
  if (!resetUnreleased && decisionRef !== null) {
    throw new Error('--decision 仅可与 --reset-unreleased 同时使用');
  }
  if (candidateRoot) assertCandidateRoot(candidateRoot);
  return candidateRoot
    ? { version, resetUnreleased, decisionRef, moduleName, candidateRoot }
    : { version, resetUnreleased, decisionRef, moduleName };
}

function parseInitialReferenceRequest([version, ...args], mode) {
  const collect = mode === '--approved-initial-reference';
  const buildKeys = [['--reference-source-root', 'sourceRoot'], ['--reference-output-root', 'referenceOutputRoot'],
    ['--candidate-id', 'candidateId']];
  const keys = new Map([['--output-root', 'outputRoot'], ['--profile', 'profile'], ...buildKeys]);
  const request = { kind: mode.slice(2), version };
  let modeCount = 0;
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === mode) {
      modeCount += 1;
      continue;
    }
    const key = keys.get(flag);
    if (!key || Object.hasOwn(request, key)) throw new Error(`initial reference 参数无效或重复：${flag}`);
    const value = args[++index];
    if (!value || value.startsWith('--')) throw new Error(`initial reference 参数缺少值：${flag}`);
    if (key.endsWith('Root') && !isAbsolute(value)) throw new Error(`initial reference ${flag} 必须是绝对路径`);
    request[key] = value;
  }
  const build = buildKeys.map(([, key]) => request[key]);
  if (modeCount !== 1 || !request.outputRoot || !request.profile || ((collect || build.some(Boolean)) && !build.every(Boolean))) {
    throw new Error('initial reference 必须显式提供完整的 Source、profile、候选和隔离输出参数');
  }
  return request;
}

// 收集当前 ABI 快照（C API symbols + WASM exports），供抽取与 diff 复用。
export function collectCurrentAbi({
  moduleName = DEFAULT_RELEASE_MODULE,
  layout = null,
  fileExistsFn = fileExists,
  readTextFn = readText,
  readBinaryFn = readBinary,
  parseWasmBinaryFunctionExportsFn = parseWasmBinaryFunctionExports,
} = {}) {
  const { capiHeaders, wasmExports, wasmBinaries } = baselineSourcePaths(moduleName);
  const wasmAccess = createWasmLayoutAccess(layout, { fileExistsFn, readTextFn, readBinaryFn });
  const missingHeaders = capiHeaders.filter((path) => !fileExistsFn(path));
  if (missingHeaders.length > 0) {
    throw new Error(`C API header 文件缺失: ${missingHeaders.join(', ')}`);
  }
  const wasmExportPaths = Array.isArray(wasmExports) ? wasmExports : [wasmExports];
  const wasmBinaryPaths = Array.isArray(wasmBinaries) ? wasmBinaries : [wasmBinaries];
  if (wasmExportPaths.length !== wasmBinaryPaths.length) {
    throw new Error('WASM exports 与 binary 输入数量不一致');
  }
  const missingWasmExports = wasmExportPaths.filter((path) => !wasmAccess.fileExists(path));
  if (missingWasmExports.length > 0) {
    throw new Error(`WASM exports 文件缺失: ${missingWasmExports.join(', ')}`);
  }
  const missingWasmBinaries = wasmBinaryPaths.filter((path) => !wasmAccess.fileExists(path));
  if (missingWasmBinaries.length > 0) {
    throw new Error(`WASM binary 文件缺失: ${missingWasmBinaries.join(', ')}`);
  }
  const parsedWasmExports = [];
  for (let index = 0; index < wasmExportPaths.length; index += 1) {
    const exportPath = wasmExportPaths[index];
    const binaryPath = wasmBinaryPaths[index];
    const declared = [...new Set(parseWasmExports(wasmAccess.readText(exportPath))
      .map(normalizeWasmExportName)
      .filter((name) => name.startsWith('ofsn_') || name === 'malloc' || name === 'free'))];
    if (declared.length === 0) {
      throw new Error(`WASM exports 解析结果为空: ${exportPath}`);
    }
    const actual = [...new Set(parseWasmBinaryFunctionExportsFn(wasmAccess.readBinary(binaryPath)))];
    const actualSet = new Set(actual);
    const declaredSet = new Set(declared);
    const missing = declared.filter((name) => !actualSet.has(name));
    const unexpected = actual.filter((name) => (
      !declaredSet.has(name) && !isEmscriptenBaseFunctionExport(name)
    ));
    if (missing.length > 0 || unexpected.length > 0) {
      throw new Error(
        `WASM binary 与 exports 清单不一致: ${binaryPath}; missing=${missing.join(',') || 'none'}; unexpected=${unexpected.join(',') || 'none'}`,
      );
    }
    parsedWasmExports.push(...declared.filter((name) => name.startsWith('ofsn_')));
  }
  if (parsedWasmExports.length === 0) {
    throw new Error(`WASM exports 解析结果为空: ${wasmExportPaths.join(', ')}`);
  }
  const symbols = capiHeaders.flatMap((header) => parseCApiSymbols(readTextFn(header)));
  const constants = capiHeaders.flatMap((header) => parseCApiConstants(readTextFn(header)));
  return {
    capiSymbols: { module: moduleName, header: capiHeaders.join(','), symbols, constants },
    wasmExports: { module: moduleName, source: wasmExportPaths.join(','), exports: [...new Set(parsedWasmExports)] },
  };
}

function createWasmLayoutAccess(layout, { fileExistsFn, readTextFn, readBinaryFn }) {
  if (!layout) {
    return {
      fileExists: fileExistsFn,
      readText: readTextFn,
      readBinary: readBinaryFn,
    };
  }
  const paths = layout.paths ?? layout;
  const outputBaseRoot = resolve(paths.outputBaseRoot);
  const toOutputRelativePath = (logicalPath) => {
    const physicalPath = resolveReleaseArtifactPath(logicalPath, { sourceRoot: paths.sourceRoot, layout });
    const outputRelativePath = relative(outputBaseRoot, physicalPath);
    if (outputRelativePath === '..' || outputRelativePath.startsWith(`..${sep}`) || isAbsolute(outputRelativePath)) {
      throw new Error(`WASM artifact 路径越出 release output root：${logicalPath}`);
    }
    return outputRelativePath.replaceAll('\\', '/');
  };
  return {
    fileExists: (logicalPath) => fileExistsFn(toOutputRelativePath(logicalPath), { rootDir: outputBaseRoot }),
    readText: (logicalPath) => readTextFn(toOutputRelativePath(logicalPath), { rootDir: outputBaseRoot }),
    readBinary: (logicalPath) => readBinaryFn(toOutputRelativePath(logicalPath), { rootDir: outputBaseRoot }),
  };
}

export function collectCurrentIdl({ moduleName = DEFAULT_RELEASE_MODULE, fileExistsFn = fileExists, readTextFn = readText } = {}) {
  const idlSources = baselineSourcePaths(moduleName).idlSources;
  const missingIdls = idlSources.filter((path) => !fileExistsFn(path));
  if (missingIdls.length > 0) {
    throw new Error(`IDL 文件缺失: ${missingIdls.join(', ')}`);
  }
  const idls = idlSources.map((path) => JSON.parse(readTextFn(path)));
  if (idls.length === 1) return idls[0];
  const [foundation, ...units] = idls;
  return {
    ...foundation,
    services: Object.assign({}, foundation.services, ...units.map((unit) => unit.services ?? {})),
    types: Object.fromEntries([
      ...Object.entries(foundation.types ?? {}),
      ...units.flatMap((unit) => Object.entries(unit.types ?? {}).map(([name, type]) => [`${unit.module}.${name}`, type])),
    ]),
    errors: {
      ...(foundation.errors ?? {}),
      values: [
        ...(foundation.errors?.values ?? []),
        ...units.flatMap((unit) => (unit.errors?.values ?? []).map((error) => ({
          ...error,
          name: `${unit.module}.${error.name}`,
        }))),
      ],
    },
  };
}

export function extractBaseline(version, options = {}) {
  if (isOrdinaryV2ReleaseVersion(version)) {
    throw new Error('当前 V2 禁止直接 extract 正式基准，请使用隔离快照与受管提升');
  }
  const moduleName = options.moduleName ?? DEFAULT_RELEASE_MODULE;
  assertBaselineWriteAllowed(version, { ...options, moduleName });
  const idl = collectCurrentIdl({ moduleName });
  const abi = collectCurrentAbi({ moduleName });
  const root = isReleaseBaselineV1(version)
    ? options.candidateRoot
    : `baseline/idl/${version}`;
  const written = isReleaseBaselineV1(version)
    ? [
      writeCandidateJson(`${root}/idl/${moduleName}.json`, idl),
      writeCandidateJson(`${root}/abi/${moduleName}/c_api_symbols.json`, abi.capiSymbols),
      writeCandidateJson(`${root}/abi/${moduleName}/wasm_exports.json`, abi.wasmExports),
    ]
    : [
      writeCanonicalJson(`baseline/idl/${version}/${moduleName}.json`, idl),
      writeCanonicalJson(`baseline/abi/${version}/${moduleName}/c_api_symbols.json`, abi.capiSymbols),
      writeCanonicalJson(`baseline/abi/${version}/${moduleName}/wasm_exports.json`, abi.wasmExports),
    ];
  return written;
}

function isReleaseBaselineV1(version) {
  const major = Number.parseInt(String(version).split('.')[0], 10);
  return Number.isInteger(major) && major >= 1;
}

function assertCandidateRoot(candidateRoot) {
  if (typeof candidateRoot !== 'string' || candidateRoot.length === 0 || candidateRoot.includes('..')) {
    throw new Error('OFSTD candidate root 必须是 repo temp/** 下的安全相对路径');
  }
  const absolute = resolve(repoRoot, candidateRoot);
  const tempRoot = resolve(repoRoot, 'temp');
  if (absolute !== tempRoot && !absolute.startsWith(`${tempRoot}\\`) && !absolute.startsWith(`${tempRoot}/`)) {
    throw new Error('OFSTD candidate root 必须位于 repo temp/**，禁止写入 formal baseline 或仓库外');
  }
  assertSafeParentChain(candidateRoot);
}

function writeCandidateJson(path, value) {
  assertSafePathForWrite(path);
  return writeCanonicalJson(path, value);
}

export function assertSafeParentChain(relativePath, options = {}) {
  return assertManagedPath(relativePath, { ...options, kind: 'any', allowMissing: true });
}

function main() {
  let request;
  try {
    request = resolveBaselineExtractionRequest(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  let written;
  try {
    if (request.kind === 'approved-initial-reference') {
      console.log(JSON.stringify(collectApprovedInitialReference(request)));
      return;
    }
    if (request.kind === 'readback-initial-reference') {
      const { record, descriptor } = readApprovedInitialReference(request);
      if (request.sourceRoot) verifyInitialReferenceReplay({ ...request, record });
      else verifyInitialReferenceReview({ record });
      const status = request.sourceRoot ? 'REFERENCE_REPLAY_VERIFIED' : 'REFERENCE_REVIEW_VERIFIED';
      console.log(JSON.stringify({ status, record: descriptor.path, referenceDigest: record.referenceDigest }));
      return;
    }
    written = extractBaseline(request.version, request);
  } catch (error) {
    console.error(`[release:baseline] ${error.message}`);
    process.exit(1);
  }
  for (const path of written) {
    console.log(`[release:baseline] wrote ${path}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('extract-baseline.mjs')) {
  main();
}
