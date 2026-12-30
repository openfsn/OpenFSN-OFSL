// 从 IDL 与 errors.json 加载方法表与错误码映射，供 matrix-runner 校验向量。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { canonicalizeTextEol } from '../../scripts/compiler/lib/canonicalize-text-eol.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';

const DEFAULT_ERRORS_PATH = 'ofsl/registry/errors.json';

/**
 * @param {string} repoRoot 仓库根目录绝对路径
 * @param {string} idlRelPath 相对仓库根的 IDL 路径
 */
export function loadModuleIdl(repoRoot, idlRelPath) {
  const idlPath = resolve(repoRoot, idlRelPath);
  const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
  return buildIdlInfo(idl, idlPath);
}

/**
 * 从 test-only DSL fixture 动态编译 IDL。
 * @param {string} repoRoot
 * @param {string} fixtureRelPath
 * @param {{ virtualSourcePath?: string, failures?: string[] }} [options]
 */
export function compileDslFixtureToIdl(repoRoot, fixtureRelPath, options = {}) {
  const failures = options.failures ?? [];
  const sourcePath = resolve(repoRoot, fixtureRelPath);
  const source = canonicalizeTextEol(readFileSync(sourcePath, 'utf8'));
  const parsedSource = parseSource(source, options.virtualSourcePath ?? fixtureRelPath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);
  const resolvedSemantic = resolveTypes(semanticModel, failures);
  const dslHash = createHash('sha256').update(source).digest('hex');
  const ir = canonicalizeIr({
    ...emitIr({
      ...resolvedSemantic,
      _provenance: {
        _source: options.virtualSourcePath ?? fixtureRelPath,
        _dslHash: dslHash,
      },
    }),
  });
  verifyIr(ir, resolvedSemantic, failures);
  return emitIdl(ir, failures);
}

/**
 * manifest 既支持仓库内现成 IDL，也支持 test-only DSL fixture。
 * @param {string} repoRoot
 * @param {{ idl?: string, idlFixture?: { dsl: string, virtualSourcePath?: string } }} manifest
 */
export function loadModuleIdlFromManifest(repoRoot, manifest) {
  const hasIdl = typeof manifest?.idl === 'string';
  const hasFixture = Boolean(manifest?.idlFixture);
  if (hasIdl === hasFixture) {
    throw new Error('manifest 必须且只能提供 idl 或 idlFixture 其中之一');
  }

  if (hasFixture) {
    const fixture = manifest.idlFixture;
    if (!fixture || typeof fixture.dsl !== 'string') {
      throw new Error('manifest.idlFixture.dsl 必须是字符串');
    }
    const failures = [];
    const idl = compileDslFixtureToIdl(repoRoot, fixture.dsl, {
      virtualSourcePath: fixture.virtualSourcePath,
      failures,
    });
    if (failures.length > 0) {
      throw new Error(`DSL fixture 编译失败 (${fixture.dsl}):\n${failures.join('\n')}`);
    }
    return buildIdlInfo(idl, resolve(repoRoot, fixture.dsl));
  }

  return loadModuleIdl(repoRoot, manifest.idl);
}

function buildIdlInfo(idl, sourcePath) {
  const moduleName = idl.module;
  if (!moduleName || typeof moduleName !== 'string') {
    throw new Error(`IDL 缺少 module 字段: ${sourcePath}`);
  }

  const methods = new Map();
  for (const service of Object.values(idl.services ?? {})) {
    for (const [name, fn] of Object.entries(service.functions ?? {})) {
      const inputParams = (fn.params ?? []).filter((param) => param.direction !== 'out');
      methods.set(name, {
        params: inputParams.map((param) => param.name),
        paramTypes: inputParams.map((param) => param.type),
        namedTypes: idl.types ?? {},
        errors: fn.errors ?? [],
        requires: fn.attributes?.requires ?? [],
        authorizationRoute: fn.attributes?.authorizationRoute,
        permissionDefinitions: idl.permissionDefinitions ?? [],
      });
    }
  }

  const moduleErrors = new Map();
  for (const entry of idl.errors?.values ?? []) {
    if (entry && typeof entry.name === 'string' && typeof entry.value === 'number') {
      moduleErrors.set(entry.name, entry.value);
    }
  }

  return { moduleName, idlPath: sourcePath, methods, moduleErrors, raw: idl };
}

/**
 * @param {string} repoRoot
 * @param {string} [errorsRelPath]
 */
export function loadErrorRegistry(repoRoot, errorsRelPath = DEFAULT_ERRORS_PATH) {
  const registryPath = resolve(repoRoot, errorsRelPath);
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));

  const globalByName = new Map();
  const globalByCode = new Map();
  for (const entry of registry.global ?? []) {
    globalByName.set(entry.name, entry.code);
    globalByCode.set(entry.code, entry.name);
  }

  const moduleBases = new Map();
  for (const [moduleName, spec] of Object.entries(registry.modules ?? {})) {
    moduleBases.set(moduleName, spec.base);
  }

  return { registryPath, globalByName, globalByCode, moduleBases, raw: registry };
}

/**
 * 解析模块级错误短名 → { code, name }。
 * 命名约定：OFSN_{MODULE}_ERR_{SHORT_NAME}，code = -(base + value)。
 */
export function resolveModuleError(moduleName, shortName, moduleErrors, moduleBases) {
  const value = moduleErrors.get(shortName);
  if (value === undefined) {
    throw new Error(`模块 ${moduleName} IDL 未登记错误: ${shortName}`);
  }
  const base = moduleBases.get(moduleName);
  if (base === undefined) {
    throw new Error(`errors.json 未登记模块 base: ${moduleName}`);
  }
  const code = -(base + value);
  const moduleUpper = moduleName.toUpperCase();
  const errUpper = shortName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
  const name = `OFSN_${moduleUpper}_ERR_${errUpper}`;
  return { code, name };
}

/** 校验向量 method 存在于 IDL。 */
export function assertMethodExists(idlInfo, method) {
  if (!idlInfo.methods.has(method)) {
    const known = [...idlInfo.methods.keys()].sort().join(', ');
    throw new Error(`向量 method "${method}" 不在 IDL 中；已知: ${known}`);
  }
}

/** 校验 expect.error 的 code/name 与注册表一致。 */
export function validateExpectError(moduleName, expectError, idlInfo, errorRegistry) {
  const { code, name } = expectError;
  if (typeof code !== 'number' || typeof name !== 'string') {
    throw new Error('expect.error 必须含 number code 与 string name');
  }

  if (errorRegistry.globalByCode.has(code)) {
    const expectedName = errorRegistry.globalByCode.get(code);
    if (name !== expectedName) {
      throw new Error(`全局错误 code=${code} 应对应 name=${expectedName}，向量写 ${name}`);
    }
    return;
  }

  for (const [shortName, value] of idlInfo.moduleErrors.entries()) {
    const base = errorRegistry.moduleBases.get(moduleName);
    if (base === undefined) continue;
    const resolved = resolveModuleError(moduleName, shortName, idlInfo.moduleErrors, errorRegistry.moduleBases);
    if (resolved.code === code) {
      if (name !== resolved.name) {
        throw new Error(`模块错误 code=${code} 应对应 name=${resolved.name}，向量写 ${name}`);
      }
      return;
    }
    void value;
  }

  throw new Error(`expect.error code=${code} name=${name} 无法在 errors.json / IDL 中解析`);
}
