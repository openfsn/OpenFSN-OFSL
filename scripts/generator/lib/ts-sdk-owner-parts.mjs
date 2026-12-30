// v2 TypeScript owner 分片计划仅承载稳定路径、依赖和模块 specifier。
import { posix } from 'node:path';
import { resolveModuleBinaryUnit } from '../load-sdk-targets.mjs';

export function buildTsSdkOwnerParts(models = [], options = {}) {
  const ordered = [...models].sort((left, right) => compareOrdinal(left.owner, right.owner));
  const byOwner = new Map();
  const byPath = new Map();
  for (const [ordinal, owner] of ordered.entries()) {
    const relativePath = tsSdkOwnerRelativePath(owner.owner, owner.className, options.moduleName);
    const fileStem = relativePath.slice('owners/'.length, -'.ts'.length);
    const pathKey = relativePath.normalize('NFC').toLowerCase();
    const previousOwner = byPath.get(pathKey);
    if (previousOwner) {
      throw new Error(`${owner.owner}: SDK owner 路径与 ${previousOwner} 存在大小写或 Unicode 规范等价冲突`);
    }
    byPath.set(pathKey, owner.owner);
    byOwner.set(owner.owner, {
      ...owner,
      ordinal,
      fileStem,
      relativePath,
      moduleSpecifier: `./owners/${fileStem}`,
    });
  }
  return ordered.map((owner) => {
    const part = byOwner.get(owner.owner);
    const dependencies = new Map();
    for (const dependencyOwner of owner.tsTypeDependencies ?? []) {
      if (dependencyOwner === owner.owner) continue;
      const dependency = byOwner.get(dependencyOwner);
      if (!dependency) {
        throw new Error(`${owner.owner}: TypeScript owner dependency is not planned: ${dependencyOwner}`);
      }
      const existing = dependencies.get(dependency.className);
      if (existing && existing.owner !== dependency.owner) {
        throw new Error(`${owner.owner}: TypeScript owner dependency class collision: ${dependency.className}`);
      }
      dependencies.set(dependency.className, dependency);
    }
    return {
      ...part,
      moduleName: options.moduleName ?? '',
      wasmBinaryUnit: options.wasmBinaryUnit ?? options.moduleName ?? '',
      wasmAssetName: options.wasmAssetName ?? options.wasmBinaryUnit ?? options.moduleName ?? '',
      canonicalJsonTypesLiteral: options.canonicalJsonTypesLiteral ?? '{}',
      typeDependencies: [...dependencies.values()]
        .sort((left, right) => compareOrdinal(left.owner, right.owner))
        .map((dependency) => ({
          ...dependency,
          moduleSpecifier: relativeModuleSpecifier(part.relativePath, dependency.relativePath),
        })),
    };
  });
}

export function relativeTsSdkOwnerWasmSpecifier(owner, className, moduleName, binaryUnit = resolveModuleBinaryUnit(moduleName)) {
  const ownerPath = tsSdkOwnerRelativePath(owner, className, moduleName);
  return posix.relative(posix.dirname(ownerPath), `${binaryUnit || moduleName}.wasm.js`);
}

export function buildV2WasmModuleLoadStatement({ isInstanceMethod, resourceLifecycle, scopeParameterName, moduleName, publicOwner }) {
  if (isInstanceMethod) {
    return `${resourceLifecycle === 'destroy' ? '' : '    this.assertLive();\n'}    const wasm = this.wasm;\n`;
  }
  const binaryUnit = resolveModuleBinaryUnit(moduleName);
  const specifier = relativeTsSdkOwnerWasmSpecifier(publicOwner, publicOwner?.split('.').at(-1), moduleName, binaryUnit);
  const binaryUnitLine = binaryUnit && binaryUnit !== moduleName ? `\n      binaryUnit: '${binaryUnit}',` : '';
  return `    const wasm = ${scopeParameterName === null ? '' : `${scopeParameterName}?.wasm ?? `}await loadOfslWasm('${moduleName}', {${binaryUnitLine}
      defaultModuleUrl: new globalThis.URL('${specifier}', import.meta.url),
    });\n`;
}

function tsSdkOwnerRelativePath(owner, className, moduleName) {
  if (typeof owner !== 'string' || owner.length === 0) {
    throw new Error('v2 TypeScript SDK owner 缺少公开 owner 标识');
  }
  const namespaceParts = owner.split('.').slice(0, -1);
  if (namespaceParts[0] === moduleName) namespaceParts.shift();
  const pathParts = [...namespaceParts, className];
  if (pathParts.some((part) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(part))) {
    throw new Error(`${owner}: SDK owner 路径段不是安全标识符`);
  }
  return `owners/${pathParts.join('/')}.ts`;
}

function relativeModuleSpecifier(sourcePath, targetPath) {
  const path = posix.relative(posix.dirname(sourcePath), targetPath).replace(/\.ts$/u, '');
  return path.startsWith('.') ? path : `./${path}`;
}

function compareOrdinal(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
