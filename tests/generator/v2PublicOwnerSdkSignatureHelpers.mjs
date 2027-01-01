// v2 SDK 公开 owner 签名测试辅助模块：提供模块投影构造、owner 签名校验与依赖图断言工具。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { generatorPrimitiveDescriptor } from '../../scripts/generator/lib/primitive-type-projection.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

export function readJsonFromRoot(root, path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}

export function createV2ModuleBuilder({ root, registry, productConfig, sharedPackagePlan }) {
  return function buildV2Module(moduleName) {
    const module = registry.modules[moduleName];
    assert.ok(module, `${moduleName}: missing module registry entry`);
    const failures = [];
    const context = buildEmitContext({
      idl: readJsonFromRoot(root, `ofsl/idl/${moduleName}/${moduleName}.json`),
      requestedModuleName: moduleName,
      sdkSurface: module.sdkSurface,
      sdkTargetIds: module.sdkTargets,
      deliveryProfile: 'module',
      coreBinding: module.coreBinding,
      packageLicense: productConfig.license,
      apiPath: productConfig.api,
      packagePlan: sharedPackagePlan,
    }, failures);
    const cppPlans = renderCppSdkHeaderPlans({
      templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
      relativeOutputPath: `dist/cpp_sdk/${moduleName}/${module.sdkSurface}.hpp`,
      outputPath: resolve(root, 'dist', 'cpp_sdk', moduleName, `${module.sdkSurface}.hpp`),
    }, context, failures);
    const cppHeader = cppPlans.map((plan) => plan.text).join('\n');
    const cppSource = cppHeader;
    const tsBarrel = renderTemplate('generator/templates/ts_sdk/sdk.ejs', context, failures);
    const tsSource = [tsBarrel, ...context.tsSdkOwnerParts.map((part) => renderTemplate(
      'generator/templates/ts_sdk/sdk-owner.ejs', { ...context, tsSdkOwnerPart: part }, failures,
    ))].join('\n');
    assert.deepEqual(failures, [], `${moduleName}: v2 SDK signature projection failures`);
    return { context, cppHeader, cppSource, tsSource };
  };
}

export function assertResourceOwnerSignature(owner, cppHeader, cppSource, tsSource) {
  for (const fn of owner.functions) {
    const signature = fn.sdkSignatureModel;
    assert.ok(signature, `${owner.owner}.${fn.method}: missing sdkSignatureModel`);
    for (const parameter of signature.parameters.filter((candidate) => candidate.publicOwner)) {
      const cppOwner = `::openfsn::${parameter.publicOwner.split('.').join('::')}`;
      const tsOwner = parameter.publicOwner.split('.').at(-1);
      assert.match(parameter.cppDeclaration, new RegExp(escapeRegExp(cppOwner)),
        `${owner.owner}.${fn.method}.${parameter.name}: C++ must use public resource owner`);
      assert.match(parameter.tsDeclaration, new RegExp(`\\b${escapeRegExp(tsOwner)}\\b`),
        `${owner.owner}.${fn.method}.${parameter.name}: TypeScript must use public resource owner`);
    }
    if (signature.isDestroy) {
      assert.equal(fn.method, 'dispose', `${owner.owner}: destroy must map to dispose`);
      assert.equal(signature.cppParamList, '', `${owner.owner}.dispose: C++ dispose must not expose self`);
      assert.equal(signature.tsParamList, '', `${owner.owner}.dispose: TypeScript dispose must not expose self`);
      assert.match(cppHeader, new RegExp(`void dispose\\(\\) noexcept;`));
      assert.match(cppSource, new RegExp(`inline void ${escapeRegExp(owner.className)}::dispose\\(\\) noexcept`));
      assert.match(tsSource, /async dispose\(\): Promise<void>/);
      continue;
    }
    if (!signature.isStatic) {
      assert.equal(signature.strippedPhysicalSelf, true,
        `${owner.owner}.${fn.method}: instance method must strip the physical owner handle`);
    }
    if (signature.isResourceFactory) {
      assert.equal(signature.isStatic, true, `${owner.owner}.${fn.method}: resource factory must be static`);
      assert.equal(signature.cppReturnType, `::openfsn::Result<::openfsn::${owner.owner.split('.').join('::')}>`,
        `${owner.owner}.${fn.method}: factory must return Result of public C++ owner`);
      assert.equal(signature.tsReturnType, owner.className,
        `${owner.owner}.${fn.method}: factory must return public TypeScript owner`);
    }
    const headerPrefix = signature.isStatic ? 'static ' : '';
    if (signature.isCallbackRegistration === true) {
      assert.ok(cppHeader.includes(`${headerPrefix}${signature.cppReturnType} ${fn.cppMethod}(${signature.cppCallbackDecl.contextPrefix}${signature.cppCallbackDecl.callbackType} ${signature.cppCallbackDecl.paramName}, void* user_data = nullptr, ${signature.cppCallbackDecl.releaseType} release = nullptr) noexcept;`),
        `${owner.owner}.${fn.method}: C++ callback header signature drift`);
      assert.ok(cppSource.includes(`inline ${signature.cppReturnType} ${owner.className}::${fn.cppMethod}(${signature.cppCallbackDecl.contextPrefix}${signature.cppCallbackDecl.callbackType} ${signature.cppCallbackDecl.paramName}, void* user_data, ${signature.cppCallbackDecl.releaseType} release) noexcept`),
        `${owner.owner}.${fn.method}: C++ callback inline signature drift`);
    } else {
      assert.ok(cppHeader.includes(`${headerPrefix}${signature.cppReturnType} ${fn.cppMethod}(${signature.cppParamList}) noexcept;`),
        `${owner.owner}.${fn.method}: C++ header signature drift`);
      assert.ok(cppSource.includes(`inline ${signature.cppReturnType} ${owner.className}::${fn.cppMethod}(${signature.cppParamList}) noexcept`),
        `${owner.owner}.${fn.method}: C++ inline signature drift`);
    }
    const tsPrefix = signature.isStatic ? 'static ' : '';
    assert.ok(tsSource.includes(`${tsPrefix}async ${fn.method}(${signature.tsParamList}): Promise<${signature.tsReturnType}>`),
      `${owner.owner}.${fn.method}: TypeScript signature drift`);
  }
}

export function assertNoPublicEngineProjection(moduleName, cppHeader, cppSource, tsSource) {
  if (moduleName !== 'deterministic_random') return;
  for (const source of [cppHeader, cppSource, tsSource]) {
    assert.doesNotMatch(source, /\b(?:class|struct|enum class)\s+Engine\b/, 'physical Engine must not have a public SDK declaration');
    assert.doesNotMatch(source, /\bEngine(?:\s*[&,>]|\s+[A-Za-z_])/,
      'physical Engine must not appear in a public SDK signature');
  }
}

export function requireOwner(context, owner) {
  const model = context.publicOwnerModels.find((candidate) => candidate.owner === owner);
  assert.ok(model, `missing public owner ${owner}`);
  return model;
}

export function collectExpectedTsOwnerDependencies(owner, types, boundWireTypes = new Set()) {
  const dependencies = new Set();
  const visitedTypes = new Set();
  const byOwner = new Map(Object.values(types).map((type) => [type.publicOwner, type]));
  const visit = (typeRef) => {
    if (!typeRef || typeof typeRef !== 'object') return;
    if (typeRef.type === 'array' || typeRef.type === 'set') {
      visit(typeRef.items);
      return;
    }
    if (typeRef.type === 'optional') {
      visit(typeRef.item);
      return;
    }
    if (typeRef.type === 'map') {
      visit(typeRef.value);
      return;
    }
    if (typeof typeRef.type !== 'string' || generatorPrimitiveDescriptor(typeRef.type) || typeRef.type === 'json_value' || boundWireTypes.has(typeRef.type)) return;
    const definition = types[typeRef.type];
    assert.ok(definition, `${owner.owner}: unknown logical type ${typeRef.type}`);
    assert.ok(definition.publicOwner, `${owner.owner}: logical type ${typeRef.type} lacks public owner`);
    if (definition.kind !== 'callback') {
      dependencies.add(definition.publicOwner);
      return;
    }
    if (visitedTypes.has(typeRef.type)) return;
    visitedTypes.add(typeRef.type);
    for (const parameter of definition.params ?? []) visit(parameter.type);
    visit(definition.returns);
  };
  const definition = byOwner.get(owner.owner);
  visit(definition?.target);
  for (const field of definition?.fields ?? []) visit(field.logicalType ?? field.type);
  for (const variant of definition?.variants ?? []) {
    for (const field of variant.fields ?? []) visit(field.logicalType ?? field.type);
  }
  for (const fn of owner.functions) {
    for (const typeRef of fn.logicalParamTypes ?? []) visit(typeRef);
    visit(fn.logicalReturnType);
    for (const field of fn.resultModel?.fields ?? []) visit(field.logicalType);
  }
  dependencies.delete(owner.owner);
  return [...dependencies].sort(compareOrdinal);
}

export function assertTsOwnerPartTypeReferences(moduleName, part, source, expectedDependencies, types) {
  const typeOnlyImports = [...source.matchAll(/^import type \{ ([A-Za-z_][A-Za-z0-9_]*) \} from '(\.[^']+)';$/gm)]
    .map((match) => ({ className: match[1], moduleSpecifier: match[2] }));
  const valueImports = [...source.matchAll(/^import \{ ([A-Za-z_][A-Za-z0-9_]*) \} from '(\.[^']+)';$/gm)]
    .map((match) => ({ className: match[1], moduleSpecifier: match[2] }));
  const expectedTypeOnlyImports = part.typeDependencies
    .filter((dependency) => dependency.resource !== true)
    .map((dependency) => ({ className: dependency.className, moduleSpecifier: dependency.moduleSpecifier }))
    .sort((left, right) => compareOrdinal(left.moduleSpecifier, right.moduleSpecifier));
  const expectedValueImports = part.typeDependencies
    .filter((dependency) => dependency.resource === true)
    .map((dependency) => ({ className: dependency.className, moduleSpecifier: dependency.moduleSpecifier }))
    .sort((left, right) => compareOrdinal(left.moduleSpecifier, right.moduleSpecifier));
  assert.deepEqual(typeOnlyImports.sort((left, right) => compareOrdinal(left.moduleSpecifier, right.moduleSpecifier)), expectedTypeOnlyImports,
    `${moduleName}.${part.owner}: type-only imports must exactly match logical value references`);
  assert.deepEqual(valueImports.sort((left, right) => compareOrdinal(left.moduleSpecifier, right.moduleSpecifier)), expectedValueImports,
    `${moduleName}.${part.owner}: value imports must exactly match logical resource references`);
  const expectedImports = [...expectedTypeOnlyImports, ...expectedValueImports];
  const sourceWithoutImports = stripCanonicalTypeRegistry(source)
    .replace(/^import type .*$/gm, '')
    .replace(/^import \{ .* \} from '[^']+';$/gm, '')
    .replace(/^\/\/.*$/gm, '')
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '');
  for (const dependency of expectedImports) {
    assert.match(sourceWithoutImports, new RegExp(`\\b${escapeRegExp(dependency.className)}\\b`),
      `${moduleName}.${part.owner}: imported ${dependency.className} must be used by its SDK signature or declaration`);
  }
  for (const [logicalName, definition] of Object.entries(types)) {
    const publicName = definition.publicOwner?.split('.').at(-1);
    if (!publicName || logicalName === publicName || logicalName === part.className) continue;
    assert.doesNotMatch(sourceWithoutImports, new RegExp(`\\b${escapeRegExp(logicalName)}\\b`),
      `${moduleName}.${part.owner}: physical logical type ${logicalName} must not leak into the TypeScript public projection`);
  }
  assert.deepEqual(part.typeDependencies.map((dependency) => dependency.owner), expectedDependencies,
    `${moduleName}.${part.owner}: owner dependency plan drift`);
}

export function stripCanonicalTypeRegistry(source) {
  return source.replace(
    /const OFSL_CANONICAL_JSON_TYPES = [\s\S]*? as Record<string, import\('@openfsn\/ofsl-runtime'\)\.OfslNamedType>;/,
    '',
  );
}

export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function compareOrdinal(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
