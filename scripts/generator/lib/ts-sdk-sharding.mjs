#!/usr/bin/env node
// v2 TypeScript SDK 的 owner 分片计划与遗留编译副本清理，仍由同一 Generator 渲染与写入。
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { basename, dirname, posix, relative, resolve } from 'node:path';
import { assertSafeArtifactDirectory } from './artifact-directory-safety.mjs';
import { renderPlannedArtifact } from './expand-templates.mjs';
export { readV2TsSdkRuntimeArtifactPlan, validateV2TsSdkRuntimeArtifacts } from './tsSdkRuntimeArtifacts.mjs';

const SDK_TEMPLATE = 'generator/templates/ts_sdk/sdk.ejs';
const OWNER_TEMPLATE = 'generator/templates/ts_sdk/sdk-owner.ejs';
const MAX_ARTIFACT_BYTES = 40_000;

export function expandV2TsSdkOwnerPlans(plans = [], context = {}, outputRoot, failures = [], options = {}) {
  if (!context.isV2 || !Array.isArray(context.tsSdkOwnerParts) || context.tsSdkOwnerParts.length === 0) {
    return plans;
  }
  const sdkPlan = plans.find((plan) => plan.templatePath === SDK_TEMPLATE);
  if (!sdkPlan) return plans;
  const moduleRoot = dirname(sdkPlan.relativeOutputPath).replaceAll('\\', '/');
  const physicalModuleRoot = dirname(sdkPlan.outputPath);
  if (!moduleRoot || moduleRoot.startsWith('..') || !isInside(resolve(options.generatedRoot ?? outputRoot), physicalModuleRoot)) {
    failures.push(`${context.moduleName}: v2 TypeScript SDK 输出目录不受 Generator 根目录约束`);
    return plans;
  }
  if (context.tsSdkOwnerParts.some((part) => part.relativePath.normalize('NFC').toLowerCase() === 'owners/_internal/canonicaljsontypes.ts')) {
    failures.push(`${context.moduleName}: 公开 owner 路径与 Generator 内部 canonical JSON 类型表冲突`);
    return plans;
  }
  const ownerPlans = context.tsSdkOwnerParts.map((part) => ({
    templatePath: OWNER_TEMPLATE,
    relativeOutputPath: `${moduleRoot}/${part.relativePath}`.replaceAll('\\', '/'),
    outputPath: resolve(physicalModuleRoot, part.relativePath),
    moduleName: context.moduleName,
    isV2: true,
    deliveryProfile: context.deliveryProfile,
    templateContext: {
      tsSdkOwnerPart: {
        ...part,
        canonicalJsonModuleSpecifier: relativeModuleSpecifier(part.relativePath, 'owners/_internal/CanonicalJsonTypes.ts'),
      },
    },
  }));
  const canonicalJsonPlan = {
    templatePath: OWNER_TEMPLATE,
    relativeOutputPath: `${moduleRoot}/owners/_internal/CanonicalJsonTypes.ts`.replaceAll('\\', '/'),
    outputPath: resolve(physicalModuleRoot, 'owners/_internal/CanonicalJsonTypes.ts'),
    moduleName: context.moduleName,
    isV2: true,
    deliveryProfile: context.deliveryProfile,
    templateContext: {
      tsSdkOwnerPart: {
        shardMode: 'canonical',
        canonicalJsonTypesLiteral: context.canonicalJsonTypesLiteral,
      },
    },
  };
  return [...plans, canonicalJsonPlan, ...ownerPlans];
}

export function isV2TsSdkOwnerPlan(plan = {}) {
  return isV2TsSdkPlan(plan)
    && plan.templatePath === OWNER_TEMPLATE
    && plan.templateContext?.tsSdkOwnerPart != null;
}

export function renderV2TsSdkOwnerPlans(plan, context, failures = [], options = {}) {
  const initialFailureCount = failures.length;
  const rendered = renderPlannedArtifact(plan, context, failures, options);
  if (!rendered || failures.length > initialFailureCount) return [];
  const ownerPart = plan.templateContext.tsSdkOwnerPart;
  const functions = Array.isArray(ownerPart.functions) ? ownerPart.functions : [];
  if (ownerPart.shardMode === 'canonical') {
    if (byteLength(rendered.text) >= MAX_ARTIFACT_BYTES) {
      failures.push(`${plan.relativeOutputPath}: canonical JSON 类型表超过 ${MAX_ARTIFACT_BYTES} bytes`);
      return [];
    }
    return [rendered];
  }
  const renderedBytes = byteLength(rendered.text);
  const requiresSharding = renderedBytes >= MAX_ARTIFACT_BYTES
    || estimateUnshardedOwnerBytes(rendered.text, ownerPart) >= MAX_ARTIFACT_BYTES;
  if (!requiresSharding) return [rendered];
  if (functions.length === 0) {
    if (renderedBytes < MAX_ARTIFACT_BYTES) return [rendered];
    failures.push(`${plan.relativeOutputPath}: TypeScript owner 的非方法内容超过 ${MAX_ARTIFACT_BYTES} bytes，无法按方法分片`);
    return [];
  }

  const shardTargetBytes = Math.max(1, Math.min(MAX_ARTIFACT_BYTES - 1, Math.floor(renderedBytes / 2)));
  const groups = [];
  let currentFunctions = [];
  let currentRendered = null;
  for (const fn of functions) {
    const candidateFunctions = [...currentFunctions, fn];
    const candidate = renderTsSdkOwnerShard(plan, context, ownerPart, candidateFunctions, groups.length, failures, options);
    if (!candidate || failures.length > initialFailureCount) return [];
    if (byteLength(candidate.text) < shardTargetBytes) {
      currentFunctions = candidateFunctions;
      currentRendered = candidate;
      continue;
    }
    if (currentRendered) groups.push(currentRendered);
    currentFunctions = [fn];
    currentRendered = renderTsSdkOwnerShard(plan, context, ownerPart, currentFunctions, groups.length, failures, options);
    if (!currentRendered || failures.length > initialFailureCount) return [];
    if (byteLength(currentRendered.text) >= MAX_ARTIFACT_BYTES) {
      failures.push(`${plan.relativeOutputPath}:${fn.name}: 单个 TypeScript SDK method/operation 超过 ${MAX_ARTIFACT_BYTES} bytes`);
      return [];
    }
  }
  if (currentRendered) groups.push(currentRendered);
  if (groups.length === 1 && functions.length > 1) {
    const middle = Math.ceil(functions.length / 2);
    groups.length = 0;
    for (const [index, methodGroup] of [functions.slice(0, middle), functions.slice(middle)].entries()) {
      const shard = renderTsSdkOwnerShard(plan, context, ownerPart, methodGroup, index, failures, options);
      if (!shard || failures.length > initialFailureCount) return [];
      if (byteLength(shard.text) >= MAX_ARTIFACT_BYTES) {
        failures.push(`${plan.relativeOutputPath}: TypeScript owner method group ${index} 超过 ${MAX_ARTIFACT_BYTES} bytes`);
        return [];
      }
      groups.push(shard);
    }
  }
  if (groups.length === 0 || groups.length > 999) {
    failures.push(`${plan.relativeOutputPath}: TypeScript owner 分片数无效：${groups.length}`);
    return [];
  }

  const ownerDirectory = basename(plan.relativeOutputPath, '.ts');
  const ownerShardDirectory = posix.join(dirname(ownerPart.relativePath), ownerDirectory);
  const entryPart = {
    ...ownerPart,
    shardMode: 'barrel',
    shardClassName: shardClassName(ownerPart.className, groups.length - 1),
    shardModuleSpecifier: relativeModuleSpecifier(
      ownerPart.relativePath,
      posix.join(ownerShardDirectory, shardFileName(ownerPart.className, groups.length - 1)),
    ),
    shardBaseModuleSpecifier: relativeModuleSpecifier(
      ownerPart.relativePath,
      posix.join(ownerShardDirectory, shardFileName(ownerPart.className, 0)),
    ),
  };
  const entryPlan = {
    ...plan,
    templateContext: { tsSdkOwnerPart: entryPart },
  };
  const entry = renderPlannedArtifact(entryPlan, context, failures, options);
  if (!entry || failures.length > initialFailureCount) return [];
  if (Buffer.byteLength(entry.text, 'utf8') >= MAX_ARTIFACT_BYTES) {
    failures.push(`${plan.relativeOutputPath}: TypeScript owner barrel 超过 ${MAX_ARTIFACT_BYTES} bytes`);
    return [];
  }
  return [entry, ...groups];
}

function estimateUnshardedOwnerBytes(renderedText, ownerPart) {
  const canonicalImport = `import { OFSL_CANONICAL_JSON_TYPES } from '${ownerPart.canonicalJsonModuleSpecifier}';\n`;
  const canonicalDeclaration = `const OFSL_CANONICAL_JSON_TYPES = ${ownerPart.canonicalJsonTypesLiteral} as Record<string, import('@openfsn/ofsl-runtime').OfslNamedType>;\n`;
  const currentBytes = byteLength(renderedText);
  const importBytes = byteLength(canonicalImport);
  if (!renderedText.includes(canonicalImport)) return currentBytes;
  return currentBytes - importBytes + byteLength(canonicalDeclaration);
}

function byteLength(text) {
  return Buffer.byteLength(text, 'utf8');
}

function renderTsSdkOwnerShard(plan, context, ownerPart, functions, index, failures, options) {
  const ownerDirectory = basename(plan.relativeOutputPath, '.ts');
  const fileName = shardFileName(ownerPart.className, index);
  const relativeOutputPath = posix.join(dirname(plan.relativeOutputPath).replaceAll('\\', '/'), ownerDirectory, fileName);
  const shardRelativePath = posix.join(dirname(ownerPart.relativePath), ownerDirectory, fileName);
  const previousClassName = index > 0 ? shardClassName(ownerPart.className, index - 1) : null;
  const wasmFileName = `${ownerPart.wasmAssetName || ownerPart.wasmBinaryUnit || context.wasmAssetName || ownerPart.moduleName || context.moduleName}.wasm.js`;
  const originalWasmSpecifier = posix.relative(posix.dirname(ownerPart.relativePath), wasmFileName);
  const shardedWasmSpecifier = posix.relative(posix.dirname(shardRelativePath), wasmFileName);
  const rebasedFunctions = rebaseShardFunctionWasmUrls(functions, originalWasmSpecifier, shardedWasmSpecifier);
  const shardPart = {
    ...ownerPart,
    relativePath: shardRelativePath,
    moduleSpecifier: relativeModuleSpecifier(ownerPart.relativePath, shardRelativePath),
    typeDependencies: (ownerPart.typeDependencies ?? []).map((dependency) => ({
      ...dependency,
      moduleSpecifier: rebaseRelativeSpecifier(ownerPart.relativePath, shardRelativePath, dependency.moduleSpecifier),
    })),
    tsPublicTypeImports: (ownerPart.tsPublicTypeImports ?? []).map((publicTypeImport) => ({
      ...publicTypeImport,
      moduleSpecifier: rebaseRelativeSpecifier(ownerPart.relativePath, shardRelativePath, publicTypeImport.moduleSpecifier),
    })),
    canonicalJsonModuleSpecifier: rebaseRelativeSpecifier(
      ownerPart.relativePath,
      shardRelativePath,
      ownerPart.canonicalJsonModuleSpecifier,
    ),
    shardResultModuleSpecifier: relativeModuleSpecifier(
      shardRelativePath,
      posix.join(dirname(ownerPart.relativePath), ownerDirectory, shardFileName(ownerPart.className, 0)),
    ),
    shardPreviousModuleSpecifier: previousClassName === null
      ? null
      : relativeModuleSpecifier(
        shardRelativePath,
        posix.join(dirname(ownerPart.relativePath), ownerDirectory, shardFileName(ownerPart.className, index - 1)),
      ),
    functions: rebasedFunctions,
    shardMode: 'part',
    shardClassName: shardClassName(ownerPart.className, index),
    shardBaseClassName: previousClassName,
    shardIsFirst: index === 0,
  };
  const shardPlan = {
    ...plan,
    outputPath: resolve(dirname(plan.outputPath), ownerDirectory, fileName),
    relativeOutputPath,
    templateContext: { tsSdkOwnerPart: shardPart },
  };
  return renderPlannedArtifact(shardPlan, context, failures, options);
}

function rebaseShardFunctionWasmUrls(functions = [], originalSpecifier, shardedSpecifier) {
  if (!originalSpecifier || !shardedSpecifier || originalSpecifier === shardedSpecifier) return functions;
  const fromLiteral = `new globalThis.URL('${originalSpecifier}', import.meta.url)`;
  const toLiteral = `new globalThis.URL('${shardedSpecifier}', import.meta.url)`;
  return functions.map((fn) => {
    if (!fn?.sdk || typeof fn.sdk !== 'object') return fn;
    let changed = false;
    const nextSdk = { ...fn.sdk };
    for (const [key, value] of Object.entries(nextSdk)) {
      if (typeof value === 'string' && value.includes(fromLiteral)) {
        nextSdk[key] = value.replaceAll(fromLiteral, toLiteral);
        changed = true;
      }
    }
    return changed ? { ...fn, sdk: nextSdk } : fn;
  });
}

function shardClassName(className, index) {
  return `${className}Part${String(index).padStart(3, '0')}`;
}

function shardFileName(className, index) {
  return `${String(index).padStart(3, '0')}-${className}Part.ts`;
}

function rebaseRelativeSpecifier(sourcePath, targetPath, specifier) {
  if (typeof specifier !== 'string' || !specifier.startsWith('.')) return specifier;
  const resolvedTarget = posix.normalize(posix.join(dirname(sourcePath), specifier));
  return relativeModuleSpecifier(targetPath, resolvedTarget);
}

function relativeModuleSpecifier(sourcePath, targetPath) {
  const specifier = posix.relative(posix.dirname(sourcePath), targetPath).replace(/\.ts$/u, '');
  return specifier.startsWith('.') ? specifier : `./${specifier}`;
}

export function validateV2TsSdkArtifactSizes(plans = [], failures = []) {
  for (const plan of plans) {
    if (!isV2TsSdkPlan(plan) || typeof plan.text !== 'string') continue;
    const size = Buffer.byteLength(plan.text, 'utf8');
    if (size >= MAX_ARTIFACT_BYTES) {
      failures.push(`${plan.relativeOutputPath}: v2 TypeScript SDK 产物 ${size} bytes，必须小于 ${MAX_ARTIFACT_BYTES}`);
    }
  }
}

export function reconcileV2TsSdkArtifacts(plans = [], options = {}) {
  const root = resolve(options.root ?? process.cwd());
  const failures = options.failures ?? [];
  const check = options.check === true;
  const modules = new Map();
  for (const plan of plans) {
    if (!isV2TsSdkPlan(plan) || plan.templatePath !== SDK_TEMPLATE) continue;
    const directory = resolve(plan.outputPath, '..');
    const entry = modules.get(directory) ?? {
      moduleName: plan.moduleName,
      directory,
      sdkSurface: inferSdkSurface(plan.relativeOutputPath),
      partPaths: new Set(),
    };
    modules.set(directory, entry);
  }
  for (const plan of plans) {
    if (!isV2TsSdkPlan(plan) || plan.templatePath !== OWNER_TEMPLATE) continue;
    const segments = String(plan.relativeOutputPath).replaceAll('\\', '/').split('/');
    const ownersIndex = segments.indexOf('owners');
    if (ownersIndex < 1) continue;
    const entry = [...modules.values()].find((item) => item.moduleName === plan.moduleName);
    if (entry && ownersIndex >= 1) entry.partPaths.add(resolve(plan.outputPath));
  }
  for (const entry of modules.values()) {
    if (!entry.sdkSurface) {
      failures.push(`${entry.moduleName}: 无法从 v2 TypeScript SDK 计划确定入口名称`);
      continue;
    }
    if (!assertSafeArtifactDirectory(root, entry.directory, failures, 'v2 TypeScript SDK')
        || !assertSafeArtifactDirectory(root, resolve(entry.directory, 'owners'), failures, 'v2 TypeScript SDK')) continue;
    invalidateCurrentOwnerDerivedArtifacts(entry, root, check, failures);
    reconcileStaleOwnerArtifacts(entry, root, check, failures);
  }
}

function isV2TsSdkPlan(plan) {
  return plan?.isV2 === true
    && typeof plan.templatePath === 'string'
    && plan.templatePath.startsWith('generator/templates/ts_sdk/')
    && plan.deliveryProfile === 'module';
}

function inferSdkSurface(relativeOutputPath) {
  const base = String(relativeOutputPath).replaceAll('\\', '/').split('/').at(-1) ?? '';
  return base.endsWith('.ts') ? base.slice(0, -3) : null;
}

function reconcileStaleOwnerArtifacts(entry, root, check, failures) {
  const owners = resolve(entry.directory, 'owners');
  if (!isInside(root, owners) || !existsSync(owners)) return;
  const currentArtifacts = new Set([...entry.partPaths].flatMap((sourcePath) => {
    const stem = relative(owners, sourcePath).replaceAll('\\', '/').replace(/\.ts$/u, '');
    return ['.ts', '.js', '.d.ts', '.js.map'].map((extension) => `${stem}${extension}`);
  }));
  reconcileOwnerDirectory(owners, owners, currentArtifacts, root, check, failures);
}

function invalidateCurrentOwnerDerivedArtifacts(entry, root, check, failures) {
  if (check) return;
  for (const sourcePath of entry.partPaths) {
    if (!assertSafeArtifactDirectory(root, dirname(sourcePath), failures, 'v2 TypeScript SDK')) continue;
    const stem = basename(sourcePath, '.ts');
    for (const extension of ['.js', '.d.ts', '.js.map']) {
      reconcileExactPath(resolve(dirname(sourcePath), `${stem}${extension}`), root, false, failures);
    }
  }
}

function reconcileOwnerDirectory(directory, ownersRoot, currentArtifacts, root, check, failures) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isSymbolicLink()) {
      failures.push(`${path}: v2 TypeScript SDK owner 目录包含符号链接，拒绝清理`);
      continue;
    }
    if (entry.isDirectory()) {
      if (!assertSafeArtifactDirectory(root, path, failures, 'v2 TypeScript SDK')) continue;
      reconcileOwnerDirectory(path, ownersRoot, currentArtifacts, root, check, failures);
      continue;
    }
    if (!entry.isFile() || !/^(?:\d{3}-[A-Za-z0-9_]+|[A-Z][A-Za-z0-9_]*)(?:\.d)?\.(?:ts|js)(?:\.map)?$/u.test(entry.name)) continue;
    const artifact = relative(ownersRoot, path).replaceAll('\\', '/');
    if (!currentArtifacts.has(artifact)) reconcileExactPath(path, root, check, failures);
  }
}

function reconcileExactPath(path, root, check, failures) {
  if (!isInside(root, path) || !existsSync(path)) return;
  if (!assertSafeArtifactDirectory(root, dirname(path), failures, 'v2 TypeScript SDK')) return;
  if (check) {
    failures.push(`v2 TypeScript SDK 存在过期编译或分片产物：${relative(root, path).replaceAll('\\', '/')}`);
    return;
  }
  rmSync(path, { force: true });
}

function isInside(root, path) {
  const relation = relative(resolve(root), resolve(path));
  return relation !== '..' && !relation.startsWith('..\\') && !relation.startsWith('../');
}
