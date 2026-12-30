// SDK 交付各目标表面（C / C++ / WASM / TS / JS）复制实现，与主流程解耦以控制单文件体积。
import {
  chmodSync,
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { findOfslPackage, projectOfslPackageManifest } from '../lib/ofsl-package-plan-loader.mjs';
import { getOfslNativeLibraryPlan } from '../lib/ofsl-package-plan.mjs';
import { resolveOfslLayoutPath } from '../lib/ofsl-output-layout.mjs';
import {
  loadModulesRegistry,
  resolveModuleBinaryUnit,
  resolveModuleSdkSurface,
  resolveModuleSdkTargetIds,
} from '../generator/load-sdk-targets.mjs';
import {
  nativeBinaryArtifactSpecs,
  nativeDemoArtifactSpec,
  resolveNativeCppSdkMode,
} from '../native/native-artifact-specs.mjs';
import { materializeUnitCmakeConfig } from './materialize-cmake-config.mjs';
import { listFoundationTypeScriptArtifacts } from './materialize-ofstd-package.mjs';
import { buildStagedPackageManifest } from './materialize-package-manifest.mjs';
import { copyPermissionCatalogs, permissionCatalogDirectory, permissionCatalogEntries } from './permission-catalog-delivery.mjs';
import {
  isTypeScriptSourceArtifact,
  listCppSdkOwnerHeaderClosure,
  listModuleCppSupportHeaders,
  listV2OwnerArtifacts,
  requireCppSdkSourcePlan,
} from './materialize-delivery-inventory.mjs';

export function copyModuleSurfaces(ctx) {
  const { moduleNames, sourceRoot, layout, deliverySurface, deliveryRoot, packagePlan } = ctx;
  for (const moduleName of moduleNames) {
    const targets = new Set(resolveModuleSdkTargetIds(moduleName, [], { rootDir: sourceRoot }));
    if (deliverySurface === 'wasm-ts') {
      if (!targets.has('ts')) throw new Error(`wasm-ts 投影要求模块启用 ts：${moduleName}`);
      const packageRoot = resolve(deliveryRoot, 'modules', moduleName, 'ts');
      mkdirSync(packageRoot, { recursive: true });
      copyPermissionCatalogs({ rootDir: sourceRoot, generatedRoot: layout.paths.generated,
        packageRoot, moduleNames: [moduleName], packagePlan });
      copyModuleTsSurface(ctx, moduleName);
      continue;
    }
    for (const surface of ['c', ...(targets.has('cpp_sdk') ? ['cpp'] : []),
      ...(deliverySurface === 'full' && targets.has('ts') ? ['ts', 'js'] : [])]) {
      const packageRoot = resolve(deliveryRoot, 'modules', moduleName, surface);
      mkdirSync(packageRoot, { recursive: true });
      copyPermissionCatalogs({ rootDir: sourceRoot, generatedRoot: layout.paths.generated,
        packageRoot, moduleNames: [moduleName], nativeRoot: resolve(layout.paths.libraries, 'native'), packagePlan });
    }
    if (moduleName === 'foundation') {
      copyFoundationCoreSurface(ctx);
    } else {
      copyModuleCoreSurface(ctx, moduleName);
    }
    if (deliverySurface === 'native-cpp') {
      if (!targets.has('cpp_sdk')) throw new Error(`native-cpp 交付面要求模块启用 cpp_sdk：${moduleName}`);
      if (moduleName === 'foundation') copyFoundationCppSurface(ctx);
      else copyModuleCppSurface(ctx, moduleName);
      continue;
    }
    if (targets.has('cpp_sdk')) {
      if (moduleName === 'foundation') copyFoundationCppSurface(ctx);
      else copyModuleCppSurface(ctx, moduleName);
    }
    if (targets.has('ts')) {
      copyModuleWasmSurface(ctx, moduleName);
      copyModuleTsSurface(ctx, moduleName);
      copyModuleJsSurface(ctx, moduleName);
    }
  }
}

export function hydrateOwnerArtifacts(ctx) {
  const { moduleNames, deliveryRoot, sourceRoot, layout } = ctx;
  for (const moduleName of moduleNames) {
    const moduleRoot = resolve(deliveryRoot, 'modules', moduleName);
    const hasTs = existsSync(resolve(moduleRoot, 'ts'));
    const hasJs = existsSync(resolve(moduleRoot, 'js'));
    if (!hasTs && !hasJs) continue;
    const ownerArtifacts = listV2OwnerArtifacts(moduleName, sourceRoot, layout.paths.generated);
    if (hasTs) copyOwnerArtifacts(ctx, moduleName, 'ts', ownerArtifacts);
    if (hasJs) copyOwnerArtifacts(ctx, moduleName, 'js', ownerArtifacts);
  }
}

function copyFoundationCoreSurface(ctx) {
  for (const header of ['ofsn_alloc.h', 'ofsn_abi.h', 'ofsn_authority.h', 'ofsn_context.h', 'ofsn_runtime_debug.h', 'ofsn_policy.h', 'ofsn_runtime.h', 'ofsn_random.h', 'ofsn_security_limits.h', 'ofsn_status.h']) {
    copyRequired(ctx, `cpp/runtime/${header}`, `modules/foundation/c/include/${header}`);
  }
  copyModuleNativeLibs(ctx, 'foundation', 'modules/foundation/c');
}

function copyFoundationCppSurface(ctx) {
  const sdkSurface = resolveModuleSdkSurface('foundation', [], { rootDir: ctx.sourceRoot });
  copyRequired(ctx, `dist/cpp_sdk/foundation/${sdkSurface}.hpp`, `modules/foundation/cpp/include/${sdkSurface}.hpp`);
  for (const header of listCppSdkOwnerHeaderClosure('foundation', sdkSurface, ctx.layout.paths.generated, ctx.sourceRoot)) {
    copyRequired(ctx, `dist/cpp_sdk/foundation/${header}`, `modules/foundation/cpp/include/${header}`);
  }
  for (const header of ['ofsn_alloc.h', 'ofsn_abi.h', 'ofsn_authority.h', 'ofsn_context.h', 'ofsn_runtime_debug.h', 'ofsn_policy.h', 'ofsn_runtime.h', 'ofsn_random.h', 'ofsn_security_limits.h', 'ofsn_status.h']) {
    copyRequired(ctx, `cpp/runtime/${header}`, `modules/foundation/cpp/include/${header}`);
  }
  copyModuleNativeLibs(ctx, 'foundation', 'modules/foundation/cpp');
}

function copyModuleCoreSurface(ctx, moduleName) {
  copyRequired(ctx, `cpp/c_api/ofsn_${moduleName}.h`, `modules/${moduleName}/c/include/ofsn_${moduleName}.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_alloc.h', `modules/${moduleName}/c/include/ofsn_alloc.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_authority.h', `modules/${moduleName}/c/include/ofsn_authority.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_context.h', `modules/${moduleName}/c/include/ofsn_context.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_runtime_debug.h', `modules/${moduleName}/c/include/ofsn_runtime_debug.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_policy.h', `modules/${moduleName}/c/include/ofsn_policy.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_random.h', `modules/${moduleName}/c/include/ofsn_random.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_runtime.h', `modules/${moduleName}/c/include/ofsn_runtime.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_security_limits.h', `modules/${moduleName}/c/include/ofsn_security_limits.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_status.h', `modules/${moduleName}/c/include/ofsn_status.h`);
  copyModuleNativeLibs(ctx, moduleName, `modules/${moduleName}/c`);
}

function copyModuleCppSurface(ctx, moduleName) {
  const sdkSurface = resolveModuleSdkSurface(moduleName, [], { rootDir: ctx.sourceRoot });
  copyRequired(ctx, `dist/cpp_sdk/${moduleName}/${sdkSurface}.hpp`, `modules/${moduleName}/cpp/include/${sdkSurface}.hpp`);
  copyRequired(ctx, `dist/cpp_sdk/${moduleName}/${sdkSurface}Types.hpp`, `modules/${moduleName}/cpp/include/${sdkSurface}Types.hpp`);
  for (const ownerHeader of listCppSdkOwnerHeaderClosure(moduleName, sdkSurface, ctx.layout.paths.generated, ctx.sourceRoot)) {
    if (ownerHeader === `${sdkSurface}Types.hpp`) continue;
    copyRequired(ctx, `dist/cpp_sdk/${moduleName}/${ownerHeader}`, `modules/${moduleName}/cpp/include/${ownerHeader}`);
  }
  copyCppSdkSourcePlan(ctx, moduleName, sdkSurface, `modules/${moduleName}/cpp/src`);
  copyRequired(ctx, `cpp/c_api/ofsn_${moduleName}.h`, `modules/${moduleName}/cpp/include/ofsn_${moduleName}.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_authority.h', `modules/${moduleName}/cpp/include/ofsn_authority.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_context.h', `modules/${moduleName}/cpp/include/ofsn_context.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_runtime_debug.h', `modules/${moduleName}/cpp/include/ofsn_runtime_debug.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_policy.h', `modules/${moduleName}/cpp/include/ofsn_policy.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_random.h', `modules/${moduleName}/cpp/include/ofsn_random.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_runtime.h', `modules/${moduleName}/cpp/include/ofsn_runtime.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_alloc.h', `modules/${moduleName}/cpp/include/ofsn_alloc.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_security_limits.h', `modules/${moduleName}/cpp/include/ofsn_security_limits.h`);
  copyRequired(ctx, 'cpp/runtime/ofsn_status.h', `modules/${moduleName}/cpp/include/ofsn_status.h`);
  for (const { source, destination } of listModuleCppSupportHeaders(moduleName)) {
    copyRequired(ctx, source, destination);
  }
  copyModuleNativeLibs(ctx, moduleName, `modules/${moduleName}/cpp`);
}

function copyCppSdkSourcePlan(ctx, moduleName, sdkSurface, destination) {
  const plan = requireCppSdkSourcePlan(moduleName, sdkSurface, ctx.sourceRoot, ctx.layout.paths.generated);
  for (const artifact of [...plan.sources, ...plan.privateSupport, `${sdkSurface}.sources.json`]) {
    copyRequired(ctx, `dist/cpp_sdk/${moduleName}/${artifact}`, `${destination}/${artifact}`);
  }
}

function copyModuleWasmSurface(ctx, moduleName) {
  const binaryUnit = resolveModuleBinaryUnit(moduleName, { rootDir: ctx.sourceRoot });
  copyRequired(ctx, `dist/wasm/${binaryUnit}/${binaryUnit}.wasm`, `modules/${moduleName}/wasm/${binaryUnit}.wasm`);
  copyRequired(ctx, `dist/wasm/${binaryUnit}/${binaryUnit}.js`, `modules/${moduleName}/wasm/${binaryUnit}.js`);
  copyRequired(ctx, `dist/wasm/${moduleName}/exports.cmake`, `modules/${moduleName}/wasm/exports.cmake`);
}

function copyModuleTsSurface(ctx, moduleName) {
  const sdkSurface = resolveModuleSdkSurface(moduleName, [], { rootDir: ctx.sourceRoot });
  const binaryUnit = resolveModuleBinaryUnit(moduleName, { rootDir: ctx.sourceRoot });
  const artifacts = moduleName === 'foundation'
    ? listFoundationTypeScriptArtifacts(ctx.layout.paths.generated)
    : [`${sdkSurface}.ts`, `${sdkSurface}.js`, `${sdkSurface}.d.ts`];
  for (const artifact of artifacts) {
    const surface = isTypeScriptSourceArtifact(artifact) ? 'src' : 'dist';
    copyRequired(ctx, `dist/ts/${moduleName}/${artifact}`, `modules/${moduleName}/ts/${surface}/${artifact}`);
  }
  copyGeneratedTypesSource(ctx, moduleName, sdkSurface, `modules/${moduleName}/ts/src`);
  copyPackageJson(ctx, `dist/ts/${moduleName}/package.json`, `modules/${moduleName}/ts/package.json`, 'ts', moduleName === 'foundation' ? 'composition:ofstd' : `unit:${moduleName}`);
  copyRequiredDir(ctx, 'packages/ofsl-runtime/dist', `modules/${moduleName}/ts/runtime/dist`);
  copyPackageJson(ctx, 'packages/ofsl-runtime/package.json', `modules/${moduleName}/ts/runtime/package.json`);
  copyRequired(ctx, `dist/wasm/${binaryUnit}/${binaryUnit}.wasm`, `modules/${moduleName}/ts/dist/${binaryUnit}.wasm`);
  copyRequired(ctx, `dist/wasm/${binaryUnit}/${binaryUnit}.js`, `modules/${moduleName}/ts/dist/${binaryUnit}.wasm.js`);
  copyGeneratedTypesSidecar(ctx, moduleName, sdkSurface, `modules/${moduleName}/ts/dist`, { includeDeclarations: true });
}

function copyModuleJsSurface(ctx, moduleName) {
  const sdkSurface = resolveModuleSdkSurface(moduleName, [], { rootDir: ctx.sourceRoot });
  const binaryUnit = resolveModuleBinaryUnit(moduleName, { rootDir: ctx.sourceRoot });
  // js/ 槽位仅保留纯净 JS 运行时与 WASM 资产，严禁拷入任何 .ts 或 .d.ts 声明文件。
  const artifacts = moduleName === 'foundation'
    ? listFoundationTypeScriptArtifacts(ctx.layout.paths.generated)
        .filter((artifact) => !isTypeScriptSourceArtifact(artifact) && !artifact.endsWith('.d.ts'))
    : [`${sdkSurface}.js`];
  for (const artifact of artifacts) {
    copyRequired(ctx, `dist/ts/${moduleName}/${artifact}`, `modules/${moduleName}/js/${artifact}`);
  }
  copyPackageJson(ctx, `dist/ts/${moduleName}/package.json`, `modules/${moduleName}/js/package.json`, 'js', moduleName === 'foundation' ? 'composition:ofstd' : `unit:${moduleName}`);
  copyRequired(ctx, `dist/wasm/${binaryUnit}/${binaryUnit}.wasm`, `modules/${moduleName}/js/${binaryUnit}.wasm`);
  copyRequired(ctx, `dist/wasm/${binaryUnit}/${binaryUnit}.js`, `modules/${moduleName}/js/${binaryUnit}.wasm.js`);
  copyGeneratedTypesSidecar(ctx, moduleName, sdkSurface, `modules/${moduleName}/js`, { includeDeclarations: false });
}

function copyGeneratedTypesSidecar(ctx, moduleName, sdkSurface, targetDir, { includeDeclarations = true } = {}) {
  for (const extension of includeDeclarations ? ['js', 'd.ts'] : ['js']) {
    const source = resolveOfslLayoutPath(ctx.layout, `dist/ts/${moduleName}/${sdkSurface}Types.${extension}`);
    if (existsSync(source)) copyAbsolute(ctx, source, `${targetDir}/${sdkSurface}Types.${extension}`);
  }
}

function copyGeneratedTypesSource(ctx, moduleName, sdkSurface, targetDir) {
  const moduleRoot = `dist/ts/${moduleName}`;
  const packageJson = JSON.parse(readFileSync(resolveOfslLayoutPath(ctx.layout, `${moduleRoot}/package.json`), 'utf8'));
  const target = packageJson.exports?.[`./${sdkSurface}Types`]?.['openfsn-src'];
  if (target === undefined) return;
  if (typeof target !== 'string' || !target.startsWith('./') || !target.endsWith('.ts')) {
    throw new Error(`TypeScript source export 非法：${moduleName}/${sdkSurface}Types`);
  }
  const sourceRelativePath = target.slice(2);
  if (sourceRelativePath.split('/').some((segment) => !segment || segment === '.' || segment === '..' || segment.includes('\\'))) {
    throw new Error(`TypeScript source export 路径非法：${moduleName}/${sdkSurface}Types`);
  }
  copyRequired(ctx, `${moduleRoot}/${sourceRelativePath}`, `${targetDir}/${sourceRelativePath}`);
}

function copyOwnerArtifacts(ctx, moduleName, surface, ownerArtifacts) {
  for (const ownerArtifact of ownerArtifacts) {
    if (surface === 'ts') {
      if (isTypeScriptSourceArtifact(ownerArtifact)) {
        copyRequired(ctx, `dist/ts/${moduleName}/${ownerArtifact}`, `modules/${moduleName}/ts/src/${ownerArtifact}`);
      } else {
        copyRequired(ctx, `dist/ts/${moduleName}/${ownerArtifact}`, `modules/${moduleName}/ts/dist/${ownerArtifact}`);
      }
      continue;
    }
    if (!isTypeScriptSourceArtifact(ownerArtifact) && !ownerArtifact.endsWith('.d.ts')) {
      copyRequired(ctx, `dist/ts/${moduleName}/${ownerArtifact}`, `modules/${moduleName}/js/${ownerArtifact}`);
    }
  }
}

function copyModuleNativeLibs(ctx, moduleName, scope) {
  const profile = loadModulesRegistry({ rootDir: ctx.sourceRoot }).modules?.[moduleName];
  if (!profile) throw new Error(`未知 Native artifact 模块：${moduleName}`);
  const cppSdkMode = scope === 'cpp' || scope.endsWith('/cpp')
    ? resolveNativeCppSdkMode({ unit: moduleName, family: profile.family })
    : 'none';
  const [library] = getOfslNativeLibraryPlan(ctx.packagePlan, [`unit:${moduleName}`]);
  for (const spec of nativeBinaryArtifactSpecs({ unit: moduleName, cppSdkMode, library,
    nativeRoot: resolve(ctx.layout.paths.libraries, 'native') })) {
    const filename = spec.path.split('/').at(-1);
    copyRequiredNativeArtifact(ctx, spec.path, `${scope}/${spec.deliveryKind}/${spec.deliveryDirectory}/${filename}`);
  }
  if (ctx.deliverySurface === 'full' && scope.endsWith('/cpp') && profile.family !== 'network') {
    materializeUnitCmakeConfig({ scopeRoot: resolve(ctx.deliveryRoot, scope), unit: moduleName,
      packagePlan: ctx.packagePlan, family: profile.family, sourceRoot: ctx.sourceRoot,
      libraryScopeRoot: library.units.every((unit) => ctx.moduleNames.includes(unit))
        ? resolve(ctx.deliveryRoot, 'modules', library.units[0], 'cpp') : resolve(ctx.deliveryRoot, scope) });
  }
  if (ctx.deliverySurface === 'full') {
    const demo = nativeDemoArtifactSpec({ unit: moduleName });
    copyOptionalNativeArtifact(
      ctx,
      demo.path,
      `${scope}/${demo.deliveryKind}/${demo.deliveryDirectory}/${demo.path.split('/').at(-1)}`,
    );
  }
}

function copyRequired(ctx, fromRel, toRel) {
  const source = fromRel.startsWith('cpp/c_api/')
    ? resolve(ctx.layout.paths.outputBaseRoot, fromRel) : resolveOfslLayoutPath(ctx.layout, fromRel);
  assertExists(source, fromRel);
  copyAbsolute(ctx, source, toRel);
}

function copyPackageJson(ctx, fromRel, toRel, packageKind, packageId) {
  const source = resolveOfslLayoutPath(ctx.layout, fromRel);
  assertExists(source, fromRel);
  const packageJson = projectOfslPackageManifest(JSON.parse(readFileSync(source, 'utf8')), ctx.packagePlan, { packageId });
  if (packageId !== undefined) packageJson.name = findOfslPackage(ctx.packagePlan, packageId).name;
  const moduleName = /^dist\/ts\/([^/]+)\/package\.json$/u.exec(fromRel)?.[1];
  if (packageKind && moduleName && permissionCatalogEntries({ rootDir: ctx.sourceRoot, moduleNames: [moduleName] }).length) {
    packageJson.files = [...new Set([...(packageJson.files ?? []), permissionCatalogDirectory])];
  }
  const stagedPackageJson = packageKind
    ? buildStagedPackageManifest(packageJson, packageKind, { apiPath: ctx.layout.config.api,
      unitProjection: ctx.deliverySurface === 'wasm-ts' || ctx.moduleNames.join() === 'foundation' })
    : packageJson;
  const target = resolve(ctx.deliveryRoot, toRel);
  assertOwnedPath({ baseRoot: ctx.deliveryRoot, target, label: toRel });
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(stagedPackageJson, null, 2)}\n`, 'utf8');
}

function copyRequiredNativeArtifact(ctx, fromRel, toRel) {
  const source = resolveOfslLayoutPath(ctx.layout, fromRel);
  assertExists(source, fromRel);
  const stat = lstatSync(source);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Native SDK 交付输入必须是普通文件：${fromRel}`);
  }
  if (stat.size === 0) {
    throw new Error(`Native SDK 交付输入是空文件：${fromRel}`);
  }
  copyAbsolute(ctx, source, toRel);
}

function copyOptionalNativeArtifact(ctx, fromRel, toRel) {
  const source = resolveOfslLayoutPath(ctx.layout, fromRel);
  if (!existsSync(source)) return;
  const stat = lstatSync(source);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size === 0) {
    throw new Error(`可选 Native SDK 交付输入必须是非空普通文件：${fromRel}`);
  }
  copyAbsolute(ctx, source, toRel);
}

function copyRequiredDir(ctx, fromRel, toRel) {
  const source = resolveOfslLayoutPath(ctx.layout, fromRel);
  assertExists(source, fromRel);
  copyAbsolute(ctx, source, toRel);
}

function copyAbsolute(ctx, source, toRel) {
  const target = resolve(ctx.deliveryRoot, toRel);
  assertOwnedPath({ baseRoot: ctx.deliveryRoot, target, label: toRel });
  mkdirSync(dirname(target), { recursive: true });
  const sourceStat = lstatSync(source);
  if (sourceStat.isFile() && !existsSync(target)) {
    copyFileSync(source, target, constants.COPYFILE_EXCL);
    chmodSync(target, sourceStat.mode);
    return;
  }
  cpSync(source, target, { recursive: true });
}

function assertExists(path, label) {
  if (!existsSync(path)) {
    throw new Error(`缺少 SDK 交付输入：${label}`);
  }
}
