// 原配置与 registry 的只读装载；所有 SDK owner 共用同一包计划投影。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { loadOfslPackageConfig } from './ofsl-package-config.mjs';
import { getOfslPackage, resolveOfslPackagePlan } from './ofsl-package-plan.mjs';
import { loadNativeLibraryFacts } from '../native/native-library-plan.mjs';

const defaultRoot = resolve(import.meta.dirname, '../..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

export function ofslPackagePlanInputs({ rootDir = defaultRoot, config, moduleNames = [] } = {}) {
  const root = resolve(rootDir);
  config ??= loadOfslPackageConfig({ sourceRoot: root }).config;
  const options = config.extensions['openfsn.ofsl'].options;
  const registry = readJson(resolve(root, options.moduleRegistry));
  const inputs = new Set(['openfsn.package.json', 'package.json', options.moduleRegistry, options.sdkTargetRegistry,
    'ofsl/schema/modules.v1.schema.json',
    'packages/ofsl-runtime/package.json', 'packages/ofsl-consumer-kit/package.json',
    'ofsl/registry/primitive-types.generated.json', 'ofsl/registry/errors.json', 'ofsl/idl/foundation/foundation.json',
    'cpp/runtime/ofsn_context.h', 'cpp/runtime/ofsn_runtime.cpp'].map((path) => resolve(root, path)));
  if (existsSync(resolve(root, 'package-lock.json'))) inputs.add(resolve(root, 'package-lock.json'));
  for (const unit of moduleNames) inputs.add(resolve(root, registry.modules[unit].idl));
  // 只解析真实 import/export 闭包；复用现有 TypeScript parser，模板字符串中的代码不构成依赖。
  const ts = createRequire(resolve(root, 'package.json'))('typescript');
  const visited = new Set();
  const collect = (file) => {
    if (visited.has(file)) return;
    if (relative(root, file).startsWith('..')) throw new Error(`包计划输入越出 sourceRoot：${file}`);
    visited.add(file);
    inputs.add(file);
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const visit = (node) => {
      let specifier;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        [specifier] = node.arguments;
        if (!specifier || !ts.isStringLiteral(specifier)) throw new Error(`包计划存在无法核实的动态 import 输入：${file}`);
      }
      if (specifier && ts.isStringLiteral(specifier) && specifier.text.startsWith('.')) {
        collect(resolve(dirname(file), specifier.text));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  };
  collect(resolve(root, 'scripts/lib/ofsl-package-plan-loader.mjs'));
  collect(resolve(root, 'scripts/native/native-library-plan.mjs'));
  return [...inputs].sort();
}

export function loadOfslPackagePlan(options = {}) {
  const rootDir = resolve(options.rootDir ?? defaultRoot);
  const config = options.config ?? loadOfslPackageConfig({ sourceRoot: rootDir }).config;
  const modulesRegistry = options.modulesRegistry ?? readJson(resolve(rootDir, config.extensions['openfsn.ofsl'].options.moduleRegistry));
  const supportPackages = options.supportPackages ?? Object.fromEntries(['runtime', 'consumer-kit'].map((key) => [
    key, readJson(resolve(rootDir, `packages/ofsl-${key}/package.json`)),
  ]));
  const preliminary = resolveOfslPackagePlan({ config, modulesRegistry, supportPackages, nativeFacts: options.nativeFacts ?? {}, publicationFacts: options.publicationFacts });
  // Native 实际依赖边须待原 owner 事实装载后判定，最终完整预检仍拒绝任何未知边或 kind。
  const deferredFactsCodes = new Set(['OFSL_NATIVE_FACTS_INCOMPLETE', 'OFSL_PACKAGE_DEPENDENCY_EDGE_UNKNOWN', 'OFSL_PACKAGE_DEPENDENCY_KIND_UNKNOWN']);
  const structuralErrors = preliminary.diagnostics.filter((item) => !deferredFactsCodes.has(item.code));
  if (structuralErrors.length > 0) throw new Error(`OFSL 包计划预检失败：${structuralErrors.map((item) => `${item.code} ${item.path} ${item.message}`).join('；')}`);
  const packageOptions = config.extensions['openfsn.ofsl'].options;
  const moduleNames = [...new Set(Object.entries(packageOptions.packages ?? {}).flatMap(([id, descriptor]) =>
    Object.values(descriptor.dependencies ?? {}).some((edge) => edge.kinds.some((kind) =>
      kind === 'static' || kind === 'dynamic' || kind === 'build')) ? preliminary.packages[id].units : []))];
  const hasExplicitLibrary = (packageOptions.native?.libraryGroups ?? []).length > 0;
  const factory = options.nativeFactsFactory ?? (hasExplicitLibrary || moduleNames.length > 0 ? loadNativeLibraryFacts : null);
  const nativeFacts = options.nativeFacts ?? factory?.({ rootDir, config, modulesRegistry, moduleNames }) ?? {};
  const plan = resolveOfslPackagePlan({ config, modulesRegistry, supportPackages, nativeFacts, publicationFacts: options.publicationFacts });
  if (!plan.valid) throw new Error(`OFSL 包计划预检失败：${plan.diagnostics.map((item) => `${item.code} ${item.path} ${item.message}`).join('；')}`);
  return plan;
}

export function findOfslPackage(plan, nameOrId) {
  // 先走公共读取器，禁止从 invalid 计划中按包名绕过全组预检。
  if (nameOrId?.startsWith('unit:') || nameOrId?.startsWith('composition:') || nameOrId?.startsWith('support:')) {
    return getOfslPackage(plan, nameOrId);
  }
  if (plan?.valid !== true) getOfslPackage(plan, 'support:runtime');
  const descriptor = plan.publications.find((item) => item.name === nameOrId);
  if (!descriptor) throw new Error(`OFSL 包计划没有发布身份：${nameOrId}`);
  return descriptor;
}

export function ofslNpmDependencies(plan, descriptor) {
  if (plan?.valid !== true) getOfslPackage(plan, 'support:runtime');
  const dependencies = {};
  for (const [id, edge] of Object.entries(descriptor.dependencies)) {
    if (!edge.kinds.some((kind) => kind === 'sdk' || kind === 'runtime')) continue;
    const dependency = getOfslPackage(plan, id);
    if (dependency.publish && dependency.name !== descriptor.name) dependencies[dependency.name] = edge.range;
  }
  return dependencies;
}

export function projectOfslPackageManifest(manifest, plan, { packageId } = {}) {
  const descriptor = findOfslPackage(plan, packageId ?? manifest.name);
  const dependencies = ofslNpmDependencies(plan, descriptor);
  for (const name of Object.keys(manifest.dependencies ?? {})) {
    if ((name.startsWith('@openfsn/ofsl-') || name === '@openfsn/ofstd') && !Object.hasOwn(dependencies, name)) {
      throw new Error(`manifest 的 OFSL 依赖不在实际包计划中：${manifest.name} → ${name}`);
    }
  }
  const result = { ...manifest, version: descriptor.version };
  result.dependencies = Object.fromEntries(Object.entries(manifest.dependencies ?? {}).filter(([name]) => !name.startsWith('@openfsn/ofsl-') && name !== '@openfsn/ofstd'));
  Object.assign(result.dependencies, dependencies);
  if (Object.keys(result.dependencies).length === 0 && !Object.hasOwn(manifest, 'dependencies')) delete result.dependencies;
  return result;
}
