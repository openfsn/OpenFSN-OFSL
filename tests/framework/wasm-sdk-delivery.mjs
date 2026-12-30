// Matrix WASM SDK 交付准备：当前 v1 C API 统一经受管 TypeScript 编译与临时隔离。
import {
  cpSync,
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import { compileTypeScriptSdkPackage } from '../../scripts/sdk/build-sdk.mjs';
import { resolveModuleBinaryUnit } from '../../scripts/generator/load-sdk-targets.mjs';
import { runMaterialize } from '../../scripts/sdk/materialize-delivery.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { assertWasmSdkBuildSession, stageBuiltWasmSdk } from './wasm-sdk-build-session.mjs';

const CURRENT_V1 = 'current-v1';

/**
 * 当前 C API 只有一个公开世代，matrix 始终使用当前 SDK 交付。
 * @param {string} repoRoot
 * @param {Record<string, unknown>} manifest
 */
export function resolveWasmSdkDeliveryProfile(repoRoot, manifest) {
  void repoRoot;
  if (manifest?.wasmSdkDelivery !== undefined) {
    throw new Error('matrix manifest 不支持额外 WASM SDK delivery 路由');
  }
  return { lane: CURRENT_V1, profile: null, profilePath: null };
}

/**
 * 交付可 import 的当前 WASM SDK，统一走受管 TypeScript 编译与临时隔离。
 * @param {{ repoRoot: string, tempDir: string, moduleName: string, manifest: Record<string, unknown>, compile?: typeof compileTypeScriptSdkPackage }} options
 */
export async function prepareWasmSdkDelivery(options) {
  const {
    repoRoot,
    tempDir,
    moduleName,
    manifest,
    compile = compileTypeScriptSdkPackage,
    outputLayout = null,
    wasmSdkBuildSession = null,
  } = options;
  const phase = resolveWasmSdkDeliveryProfile(repoRoot, manifest);
  const layout = outputLayout ?? resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: repoRoot });
  const paths = layout.paths;
  if (wasmSdkBuildSession) assertWasmSdkBuildSession(wasmSdkBuildSession,
    { repoRoot, outputLayout: layout, moduleName }, { verifyBytes: false });
  const materializedRoot = resolveInsideTemp(repoRoot, tempDir, 'materialized');
  await runMaterialize({
    skipBuild: true,
    deliverySurface: 'wasm-ts',
    moduleNames: [moduleName],
    profileName: moduleName,
    deliveryRoot: materializedRoot,
    sourceRoot: repoRoot,
    outputRoot: paths.outputBaseRoot,
    mode: paths.mode,
    candidateId: paths.candidateId ?? undefined,
    outputTarget: paths.outputTarget,
  });
  return prepareCurrentSdk({ repoRoot, tempDir, moduleName, compile, phase, materializedRoot,
    generatedRoot: paths.generated, outputLayout: layout, wasmSdkBuildSession });
}

/**
 * @param {{ repoRoot: string, tempDir: string, moduleName: string, compile: typeof compileTypeScriptSdkPackage, phase: { lane: string, profilePath: string | null }, materializedRoot: string }} options
 */
function prepareCurrentSdk({ repoRoot, tempDir, moduleName, compile, phase, materializedRoot, generatedRoot,
  outputLayout, wasmSdkBuildSession }) {
  const materializedTsRoot = resolveInsideTemp(
    repoRoot,
    materializedRoot,
    'modules',
    moduleName,
    'ts',
  );
  const sourceRoot = resolveInsideRepo(repoRoot, relative(repoRoot, resolve(generatedRoot, 'ts', moduleName)), 'active TS SDK source root');
  const outputRoot = resolveInsideTemp(repoRoot, tempDir, 'current-sdk');
  const result = wasmSdkBuildSession
    ? stageBuiltWasmSdk(wasmSdkBuildSession, { repoRoot, outputLayout, moduleName, materializedTsRoot, outputRoot })
    : compile({ sourceRoot, outputRoot, root: repoRoot });
  if (!result?.artifactPlan) {
    throw new Error(`当前 SDK 临时交付缺少 owner artifact plan：${moduleName}`);
  }
  assertNoReparseTree(outputRoot, '当前 matrix 临时 SDK');
  assertNoCheckoutLeak(repoRoot, outputRoot);
  const packageJson = readJson(resolve(outputRoot, 'package.json'), '当前 SDK package');
  const entry = packageJson.exports?.['.']?.default;
  if (typeof entry !== 'string' || !/^\.\/[A-Za-z0-9_]+\.js$/u.test(entry)) {
    throw new Error(`当前 SDK package 缺少受管 JS barrel：${moduleName}`);
  }
  const modulePath = resolve(outputRoot, entry.slice(2));
  if (!existsSync(modulePath)) throw new Error(`当前 SDK JS barrel 缺失：${modulePath}`);
  const wasmAssetName = resolveModuleBinaryUnit(moduleName, { rootDir: repoRoot });
  const sourceWasmEntrypoint = resolve(materializedTsRoot, 'dist', `${wasmAssetName}.wasm.js`);
  const sourceWasmBinary = resolve(materializedTsRoot, 'dist', `${wasmAssetName}.wasm`);
  if (!existsSync(sourceWasmEntrypoint)) throw new Error(`WASM entrypoint 缺失：${sourceWasmEntrypoint}`);
  if (!existsSync(sourceWasmBinary)) throw new Error(`WASM binary 缺失：${sourceWasmBinary}`);
  const wasmEntrypoint = resolve(outputRoot, `${wasmAssetName}.wasm.js`);
  cpSync(sourceWasmEntrypoint, wasmEntrypoint, { force: true });
  cpSync(sourceWasmBinary, resolve(outputRoot, `${wasmAssetName}.wasm`), { force: true });
  return {
    lane: phase.lane,
    profilePath: phase.profilePath,
    sdkRoot: outputRoot,
    modulePath,
    wasmEntrypoint,
    binaryUnit: wasmAssetName,
    artifactPlan: result.artifactPlan,
    compatibility: null,
  };
}

function resolveInsideRepo(repoRoot, path, label) {
  if (typeof path !== 'string' || path.trim() === '' || isAbsolute(path)) {
    throw new Error(`${label} 必须是 repo 内相对路径：${path ?? 'missing'}`);
  }
  const resolved = resolve(repoRoot, path);
  if (!isInside(repoRoot, resolved)) throw new Error(`${label} 越出 checkout：${path}`);
  return resolved;
}

function resolveInsideTemp(repoRoot, ...segments) {
  const path = resolve(...segments);
  const tempRoot = resolve(repoRoot, 'temp');
  if (!isInside(tempRoot, path)) throw new Error(`隔离 WASM SDK 路径必须位于 repo/temp：${path}`);
  return path;
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`无法读取 ${label}：${path}：${error.message}`);
  }
}

function assertNoCheckoutLeak(repoRoot, directory) {
  const checkoutPath = resolve(repoRoot).replaceAll('\\', '/').toLowerCase();
  for (const path of collectDerivedSdkFiles(directory)) {
    const text = readFileSync(path, 'utf8').replaceAll('\\', '/').toLowerCase();
    if (text.includes(checkoutPath)) throw new Error(`临时 SDK 产物泄漏 checkout 路径：${path}`);
  }
}

function collectDerivedSdkFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...collectDerivedSdkFiles(path));
    else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.d.ts'))) files.push(path);
  }
  return files.sort();
}

function assertNoReparseTree(directory, label) {
  const visit = (current) => {
    const stat = lstatSync(current);
    if (stat.isSymbolicLink?.() || stat.isReparsePoint?.()) {
      throw new Error(`${label} 不得包含 link/reparse：${current}`);
    }
    if (!stat.isDirectory()) return;
    for (const entry of readdirSync(current, { withFileTypes: true })) visit(resolve(current, entry.name));
  };
  visit(directory);
}

function isInside(root, path) {
  const relation = relative(resolve(root), resolve(path));
  return relation !== '' && relation !== '..' && !relation.startsWith(`..${sep}`) && !relation.startsWith('../');
}
