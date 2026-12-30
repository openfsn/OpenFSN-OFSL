// 汇集 API catalog 测试共用的上下文、绑定与临时包夹具。
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { repoRoot } from '../config/testSupport.mjs';
import { createFixtureRoot } from './support/foundationCatalogAssertions.mjs';

const registry = readJson('ofsl/registry/modules.json');
const packageIdentity = { name: '@openfsn/catalog-fixture', version: '2.0.0' };
function readJson(path) {
  return JSON.parse(readFileSync(join(repoRoot, path), 'utf8'));
}

function makeContext(moduleName) {
  const metadata = registry.modules[moduleName];
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(metadata.idl),
    requestedModuleName: moduleName,
    sdkSurface: metadata.sdkSurface,
    sdkTargetIds: metadata.sdkTargets,
    coreBinding: metadata.coreBinding,
  }, failures);
  assert.deepEqual(failures, []);
  return context;
}

function fixtureHeader(emitContext, language) {
  if (language === 'c') {
    const symbols = emitContext.moduleName === 'foundation'
      ? emitContext.foundationSymbols.filter((item) => item.v2?.exposure === 'portable_api').map((item) => item.cName)
      : emitContext.functions.map((item) => item.cSymbol ?? item.cAbi?.cName);
    return [...new Set(symbols.filter(Boolean))].map((name) => `void ${name}(void);`).join('\n') + '\n';
  }
  const blocks = [];
  for (const owner of emitContext.publicOwnerModels) {
    const members = (owner.functions ?? []).map((fn) => `  void ${fn.cppMethod ?? fn.method}();`).join('\n');
    if (owner.typeKind === 'enum') blocks.push(`namespace openfsn::${owner.cppNamespace} { enum class ${owner.className} {}; }`);
    else if (owner.typeKind === 'alias' || owner.typeKind === 'union') blocks.push(`namespace openfsn::${owner.cppNamespace} { using ${owner.className} = int; }`);
    else {
      const keyword = owner.typeKind === 'struct' ? 'struct' : 'class';
      blocks.push(`namespace openfsn::${owner.cppNamespace} { ${keyword} ${owner.className} { public:\n${members}\n}; }`);
    }
    for (const result of owner.resultModels ?? []) {
      blocks.push(`namespace openfsn::${owner.cppNamespace} { struct ${result.cppName} {}; }`);
    }
  }
  return blocks.join('\n') + '\n';
}

function makeCompositionContexts() {
  return registry.sdkCompositions.ofstd.contractUnits.map(makeContext);
}

function writeScriptBindingFixture(packageRoot, context, binding) {
  if (!['typescript', 'javascript'].includes(binding.language)) return;
  const projection = binding.projection === 'types' ? 'types' : 'sdk';
  const source = buildScriptFixture(context, projection, binding.language);
  writeScriptFixtureFiles(packageRoot, binding.entry, source);
  if (binding.language === 'javascript' && binding.declaration) {
    const declaration = buildScriptFixture(context, projection, 'typescript');
    writeScriptFixtureFiles(packageRoot, binding.declaration, declaration);
  }
}

function writeScriptFixtureFiles(packageRoot, entry, fixture) {
  const entryDirectory = entry.split(/[\\/]/u).slice(0, -1).filter(Boolean);
  const entryPath = join(packageRoot, ...entry.split(/[\\/]/u));
  mkdirSync(join(entryPath, '..'), { recursive: true });
  writeFileSync(entryPath, fixture.entry, 'utf8');
  for (const [relativePath, content] of fixture.modules) {
    const path = join(packageRoot, ...entryDirectory, ...relativePath.split('/'));
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }
}

function buildScriptFixture(context, projection, language) {
  const isTypeScript = language === 'typescript';
  const rootExports = [];
  const modules = [];
  if (projection === 'types') {
    const typeModels = Object.values(context.namedTypeModels ?? {}).filter((model) => (
      model.exposure !== 'internal' && ['enum', 'struct'].includes(model.kind)
    ));
    for (const model of typeModels) {
      const modulePath = `types/owners/${model.name}.${isTypeScript ? 'd.ts' : 'js'}`;
      const assertionName = model.kind === 'enum' ? `assert${model.name}` : null;
      const specifier = `./types/owners/${model.name}.js`;
      if (isTypeScript) {
        rootExports.push(`export { ${model.name} } from '${specifier}';`);
        if (assertionName) rootExports.push(`export { ${assertionName} } from '${specifier}';`);
      } else if (model.kind === 'enum') {
        rootExports.push(`export { ${model.name}, ${assertionName} } from '${specifier}';`);
      }
      const declarations = model.kind === 'enum'
        ? [`export declare enum ${model.name} { Value = 0 }`, ...(assertionName
          ? [`export declare function ${assertionName}(value: unknown): asserts value is ${model.name};`]
          : [])]
        : [`export interface ${model.name} {}`];
      const runtime = model.kind === 'enum'
        ? [`export const ${model.name} = Object.freeze({ Value: 0 });`, `export function ${assertionName}(value) { return value; }`]
        : [];
      modules.push([modulePath, `${(isTypeScript ? declarations : runtime).join('\n')}\n`]);
    }
    if (isTypeScript) {
      const resultNames = (context.publicOwnerModels ?? []).flatMap((owner) => (
        (owner.resultModels ?? []).map((result) => result.name)
      ));
      rootExports.push(...[...new Set(resultNames)].map((name) => `export interface ${name} {}`));
    }
    return { entry: `${rootExports.join('\n')}\n`, modules };
  }

  for (const owner of scriptOwners(context)) {
    const ownerModulePath = scriptOwnerModulePath(owner.owner, owner.className);
    const modulePath = `${ownerModulePath}.${isTypeScript ? 'd.ts' : 'js'}`;
    const specifier = `./${ownerModulePath}.js`;
    const hasRuntimeValue = !['alias', 'union'].includes(owner.typeKind);
    if (isTypeScript || hasRuntimeValue) rootExports.push(`export { ${owner.className} } from '${specifier}';`);
    if (isTypeScript && owner.methods.length === 0
        && owner.typeKind !== 'class' && owner.typeKind !== null && owner.typeKind !== undefined) {
      if (owner.typeKind === 'alias' || owner.typeKind === 'union') {
        modules.push([modulePath, `export type ${owner.className} = unknown;\n`]);
      } else if (owner.typeKind === 'enum') {
        modules.push([modulePath, `export declare enum ${owner.className} { Value = 0 }\n`]);
      } else {
        modules.push([modulePath, `export interface ${owner.className} {}\n`]);
      }
    } else if (isTypeScript) {
      const members = owner.methods.map((method) => `  static ${method}(...args: unknown[]): unknown;`);
      const results = owner.results.map((name) => `export interface ${name} {}`);
      modules.push([modulePath, [`export declare class ${owner.className} {`, ...members, '}', ...results].join('\n') + '\n']);
    } else if (hasRuntimeValue) {
      const members = owner.methods.map((method) => `  static ${method}(...args) { return args[0]; }`);
      const body = owner.typeKind === 'enum'
        ? `export const ${owner.className} = Object.freeze({ Value: 0 });`
        : [`export class ${owner.className} {`, ...members, '}'].join('\n');
      modules.push([modulePath, `${body}\n`]);
    }
    if (isTypeScript) {
      for (const resultName of owner.results) rootExports.push(`export type { ${resultName} } from '${specifier}';`);
    }
  }

  for (const owner of scriptOwners(context)) {
    if (owner.typeKind !== 'union') continue;
    for (const functionName of [`encode${owner.className}Transport`, `decode${owner.className}Transport`]) {
      rootExports.push(isTypeScript
        ? `export declare function ${functionName}(...args: unknown[]): unknown;`
        : `export function ${functionName}(...args) { return args[0]; }`);
    }
  }
  return { entry: `${rootExports.join('\n')}\n`, modules };
}

function scriptOwners(context) {
  const owners = new Map();
  for (const model of context.publicOwnerModels ?? []) {
    owners.set(model.owner, {
      owner: model.owner,
      className: model.className,
      typeKind: model.typeKind ?? 'class',
      methods: model.functions.map((fn) => fn.method),
      results: (model.resultModels ?? []).map((result) => result.name),
    });
  }
  return [...owners.values()];
}

function scriptOwnerModulePath(owner, className) {
  const segments = owner.split('.').slice(1, -1);
  return ['owners', ...segments, `${className}`].join('/');
}

function createPackageRoot({
  moduleName = 'crypto_primitives',
  sdkSurface = 'CryptoPrimitives',
  wasmExports = [],
  identity = packageIdentity,
  packageExports,
  apiExport = './docs/api/base.api.json',
  files,
} = {}) {
  const packageRoot = createFixtureRoot('producer-');
  const packageJson = {
    ...identity,
    type: 'module',
    exports: packageExports ?? {
      '.': { types: `./${sdkSurface}.d.ts`, default: `./${sdkSurface}.js` },
      [`./${sdkSurface}Types`]: { types: `./${sdkSurface}Types.d.ts`, default: `./${sdkSurface}Types.js` },
      './api': apiExport,
    },
    files: files ?? ['docs/api', 'include', `${sdkSurface}.d.ts`, `${sdkSurface}.js`, `${sdkSurface}Types.d.ts`, `${sdkSurface}Types.js`, `${moduleName}.wasm`],
  };
  writeFileSync(join(packageRoot, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`, 'utf8');
  const emitContext = makeContext(moduleName);
  for (const file of [
    `include/ofsn_${moduleName}.h`,
    `include/${sdkSurface}.hpp`,
    `${sdkSurface}.d.ts`,
    `${sdkSurface}.js`,
    `${sdkSurface}Types.d.ts`,
    `${sdkSurface}Types.js`,
    `${moduleName}.wasm`,
  ]) {
    const path = join(packageRoot, file);
    mkdirSync(join(path, '..'), { recursive: true });
    const source = file === `include/ofsn_${moduleName}.h`
      ? fixtureHeader(emitContext, 'c')
      : file === `include/${sdkSurface}.hpp`
        ? fixtureHeader(emitContext, 'cpp')
        : null;
    writeFileSync(path, file.endsWith('.wasm') ? wasmModule(wasmExports) : source ?? 'export {}\n', 'utf8');
  }
  for (const binding of [
    { language: 'typescript', projection: 'sdk', entry: `${sdkSurface}.d.ts` },
    { language: 'javascript', projection: 'sdk', entry: `${sdkSurface}.js`, declaration: `${sdkSurface}.d.ts` },
    { language: 'typescript', projection: 'types', entry: `${sdkSurface}Types.d.ts` },
    { language: 'javascript', projection: 'types', entry: `${sdkSurface}Types.js`, declaration: `${sdkSurface}Types.d.ts` },
  ]) writeScriptBindingFixture(packageRoot, emitContext, binding);
  return packageRoot;
}

function wasmModule(exportNames) {
  const encodeNumber = (value) => {
    const bytes = [];
    do {
      let byte = value & 0x7f;
      value >>>= 7;
      if (value !== 0) byte |= 0x80;
      bytes.push(byte);
    } while (value !== 0);
    return bytes;
  };
  const encodeString = (value) => {
    const bytes = [...Buffer.from(value, 'utf8')];
    return [...encodeNumber(bytes.length), ...bytes];
  };
  const section = (id, payload) => [id, ...encodeNumber(payload.length), ...payload];
  const functionCount = exportNames.length;
  const typeSection = section(1, [1, 0x60, 0, 0]);
  const functionSection = section(3, [functionCount, ...Array(functionCount).fill(0)]);
  const exports = [functionCount];
  exportNames.forEach((name, index) => exports.push(...encodeString(name), 0, ...encodeNumber(index)));
  const exportSection = section(7, exports);
  const bodies = [functionCount];
  for (let index = 0; index < functionCount; index += 1) bodies.push(2, 0, 0x0b);
  const codeSection = section(10, bodies);
  return Buffer.from([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...typeSection,
    ...functionSection,
    ...exportSection,
    ...codeSection,
  ]);
}

function bindings({ moduleName = 'crypto_primitives', sdkSurface = 'CryptoPrimitives', wasm = false } = {}) {
  return [
    { id: 'c', language: 'c', format: 'header', entry: `include/ofsn_${moduleName}.h` },
    { id: 'cpp', language: 'cpp', format: 'header', entry: `include/${sdkSurface}.hpp` },
    { id: 'ts', language: 'typescript', format: 'declarations', entry: `${sdkSurface}.d.ts`, declaration: `${sdkSurface}.d.ts` },
    { id: 'js', language: 'javascript', format: 'esm', entry: `${sdkSurface}.js`, declaration: `${sdkSurface}.d.ts` },
    { id: 'ts:types', language: 'typescript', format: 'declarations', entry: `${sdkSurface}Types.d.ts`, declaration: `${sdkSurface}Types.d.ts`, projection: 'types' },
    { id: 'js:types', language: 'javascript', format: 'esm', entry: `${sdkSurface}Types.js`, declaration: `${sdkSurface}Types.d.ts`, projection: 'types' },
    ...(wasm ? [{ id: 'wasm', format: 'wasm', entry: `${moduleName}.wasm` }] : []),
  ];
}

export { packageIdentity, makeContext, fixtureHeader, makeCompositionContexts, writeScriptBindingFixture, createPackageRoot, bindings };
