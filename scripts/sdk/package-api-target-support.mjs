// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/package-api-v2
// package-api catalog 6 维目标支持度透传、v2 C ABI/权限/资源/错误码元数据提取与四条件 exports 收集辅助模块。
import { TARGET_SUPPORT_PLATFORMS } from '@openfsn/package-config/api';
import { buildOperationStartPrototype, operationResultKind } from '../generator/lib/operation-model.mjs';

/**
 * 规范化 targetSupport 对象，保留 package-api v1/v2 schema 允许的 6 维平台字段与对应 <dim>Reason。
 *
 * @param {unknown} raw
 * @returns {Record<string, string> | undefined}
 */
export function normalizeTargetSupport(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  if (typeof raw.web !== 'string' || raw.web.length === 0) return undefined;
  const normalized = { web: raw.web };
  for (const platform of TARGET_SUPPORT_PLATFORMS) {
    if (platform !== 'web' && typeof raw[platform] === 'string' && raw[platform].length > 0) {
      normalized[platform] = raw[platform];
    }
    const reasonKey = `${platform}Reason`;
    if (typeof raw[reasonKey] === 'string' && raw[reasonKey].trim().length > 0) {
      normalized[reasonKey] = raw[reasonKey];
    }
  }
  return normalized;
}

function sameTargetSupport(left, right) {
  if (!left || !right) return false;
  for (const platform of TARGET_SUPPORT_PLATFORMS) {
    if ((left[platform] ?? undefined) !== (right[platform] ?? undefined)) return false;
    const reasonKey = `${platform}Reason`;
    if ((left[reasonKey] ?? undefined) !== (right[reasonKey] ?? undefined)) return false;
  }
  return true;
}

/**
 * 从 emit context 对应的 IDL 读取服务级 targetSupport。
 *
 * @param {object} context
 * @returns {Record<string, string> | undefined}
 */
export function resolveServiceTargetSupport(context) {
  const services = context?.idl?.services;
  if (!services || typeof services !== 'object') return undefined;
  const service = (context.serviceName && services[context.serviceName])
    ?? Object.values(services)[0]
    ?? null;
  return normalizeTargetSupport(service?.attributes?.targetSupport);
}

/**
 * 从 emit context 对应的 IDL 读取方法级 targetSupport（方法级覆盖服务级）。
 *
 * @param {object} context
 * @param {object} fn
 * @returns {Record<string, string> | undefined}
 */
export function resolveMethodTargetSupport(context, fn) {
  const services = context?.idl?.services;
  if (!services || typeof services !== 'object') {
    return normalizeTargetSupport(fn?.targetSupport);
  }
  const service = (context.serviceName && services[context.serviceName])
    ?? Object.values(services)[0]
    ?? null;
  const idlFn = fn?.name ? service?.functions?.[fn.name] : null;
  return normalizeTargetSupport(
    idlFn?.attributes?.targetSupport
    ?? fn?.targetSupport
    ?? service?.attributes?.targetSupport,
  );
}

/**
 * 为 owner 类型符号解析 targetSupport：
 * 若 owner 下所有公开方法拥有一致的 targetSupport 则继承该值，否则回退服务级 targetSupport。
 *
 * @param {object} context
 * @param {object} owner
 * @returns {Record<string, string> | undefined}
 */
export function resolveOwnerTargetSupport(context, owner) {
  const methods = owner?.functions ?? [];
  if (methods.length > 0) {
    const resolved = methods.map((fn) => resolveMethodTargetSupport(context, fn));
    const first = resolved[0];
    if (first && resolved.every((item) => sameTargetSupport(item, first))) {
      return { ...first };
    }
  }
  return resolveServiceTargetSupport(context);
}

/**
 * 递归收集 package.json exports 中的全部相对导出目标，兼容四条件对象
 * （ofsl-web、browser、openfsn-src、default 含嵌套 { types, default }）与普通字符串/数组。
 *
 * @param {unknown} value
 * @param {string[]} [targets]
 * @returns {string[]}
 */
export function collectExportTargets(value, targets = []) {
  if (typeof value === 'string') {
    if (value.length > 0 && !targets.includes(value)) targets.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectExportTargets(item, targets);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectExportTargets(item, targets);
  }
  return targets;
}

/**
 * 校验 package.json files 与 exports（兼容四条件嵌套对象）是否覆盖 catalog 与全部 TS/JS binding 入口。
 */
export function validatePackageFiles(packageMetadata, apiPath, bindings) {
  if (!packageMetadata || !Array.isArray(packageMetadata.files)) {
    throw new TypeError('package.json 必须显式声明 files 并包含 API catalog 与 binding 文件');
  }
  for (const path of [apiPath, ...bindings.flatMap((binding) => [binding.entry, binding.declaration].filter(Boolean))]) {
    if (!isCoveredByPackageFiles(packageMetadata.files, path)) {
      throw new TypeError(`package.json files 未包含包内 API 路径：${path}`);
    }
  }
  const targets = collectExportTargets(packageMetadata.exports);
  for (const binding of bindings) {
    if (!['typescript', 'javascript'].includes(binding.language)) continue;
    if (!targets.some((target) => exportTargetMatches(target, binding.entry))) {
      throw new TypeError(`binding.entry 未出现在 package.json exports：${binding.id}`);
    }
  }
}

export function exportTargetMatches(target, entry) {
  const normalizedTarget = target.startsWith('./') ? target.slice(2) : target;
  if (!normalizedTarget.includes('*')) return normalizedTarget === entry;
  const expression = new RegExp(`^${normalizedTarget.split('*').map(escapeRegExp).join('[^/]+')}$`, 'u');
  return expression.test(entry);
}

export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function isCoveredByPackageFiles(files, target) {
  return files.some((file) => {
    if (typeof file !== 'string' || file.length === 0) return false;
    const normalized = file.replaceAll('\\', '/').replace(/^\.\//u, '');
    if (normalized === target || normalized.endsWith('/') && target.startsWith(normalized)) return true;
    if (!normalized.includes('*')) return target.startsWith(`${normalized}/`);
    return new RegExp(`^${normalized.split('*').map(escapeRegExp).join('[^/]*')}(?:/|$)`, 'u').test(target);
  });
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function resolvePrimaryService(context) {
  const services = context?.idl?.services;
  if (!services || typeof services !== 'object') return null;
  return (context.serviceName && services[context.serviceName]) ?? Object.values(services)[0] ?? null;
}

/**
 * 核验预处理后的 C 头文件闭包中是否存在目标 `#define <macroName>` 宏定义。
 */
export function headerHasMacroDefine(source, macroName) {
  if (typeof macroName !== 'string' || macroName.length === 0 || !source) return false;
  return new RegExp(`^\\s*#\\s*define\\s+${escapeRegExp(macroName)}\\b`, 'mu').test(source);
}

/**
 * 将 emitContext 的逻辑类型结构格式化为可读非空字符串。
 */
export function formatLogicalTypeName(logicalType) {
  if (typeof logicalType === 'string' && logicalType.trim().length > 0) return logicalType.trim();
  if (!logicalType || typeof logicalType !== 'object') return undefined;
  const type = typeof logicalType.type === 'string' ? logicalType.type.trim() : '';
  if (!type) return undefined;
  if (type === 'array' || type === 'set' || type === 'optional') {
    const item = formatLogicalTypeName(logicalType.item);
    return item ? `${type}<${item}>` : type;
  }
  if (type === 'map') {
    const key = formatLogicalTypeName(logicalType.key);
    const value = formatLogicalTypeName(logicalType.value);
    return key && value ? `map<${key},${value}>` : type;
  }
  if (type === 'pointer') {
    const pointee = typeof logicalType.pointee === 'string' && logicalType.pointee.trim().length > 0
      ? logicalType.pointee.trim()
      : 'void';
    return `pointer<${pointee}>`;
  }
  return type;
}

/**
 * 从业务方法 emitContext 模型提取 package-api v2 的 `cAbi` 结构化契约。
 */
export function resolveMethodCAbi(context, fn, references, bindings) {
  const rawCAbi = fn?.cAbi;
  const cSymbol = fn?.cSymbol ?? rawCAbi?.cName;
  if (!rawCAbi || typeof cSymbol !== 'string' || cSymbol.length === 0) return undefined;

  const cHeaderBindings = bindings.filter((binding) => (
    binding.language === 'c'
    && binding.format === 'header'
    && references.some((reference) => reference.id === binding.id)
  ));
  const unitHeaderName = typeof context?.moduleName === 'string' && context.moduleName.length > 0
    ? `ofsn_${context.moduleName}.h`
    : null;
  const cHeaderBinding = (unitHeaderName
    ? cHeaderBindings.find((binding) => binding.entry === unitHeaderName || binding.entry.endsWith(`/${unitHeaderName}`))
    : undefined)
    ?? cHeaderBindings[0];

  const opModel = fn.operationModel;
  const isDeferred = fn.isAsyncOperation === true && Boolean(opModel?.requestTakeSymbol || opModel?.symbols?.requestTake);
  const asyncKind = isDeferred ? 'deferred' : fn.isAsyncOperation === true ? 'async' : 'sync';
  if (asyncKind === 'async' && !opModel) {
    throw new TypeError(`${cSymbol}: async 方法缺少 operationModel，无法构建完整 C ABI operationSymbols`);
  }

  const allParams = [...(rawCAbi.params ?? []), ...(rawCAbi.explicitOutParams ?? [])];
  const paramSource = asyncKind === 'async' ? (rawCAbi.params ?? []) : allParams;
  const parameters = paramSource.map((param) => {
    const logicalType = formatLogicalTypeName(param.logicalType);
    return {
      name: param.name,
      cName: param.cName,
      direction: param.direction === 'out' ? 'out' : 'in',
      cDecls: [...(param.cDecls ?? [])],
      abiKind: param.abiKind,
      ...(typeof param.marshalKind === 'string' && param.marshalKind.length > 0 ? { marshalKind: param.marshalKind } : {}),
      ...(logicalType ? { logicalType } : {}),
    };
  });

  const rawReturns = rawCAbi.returns ?? { abiKind: 'void', cDecls: [] };
  const returns = asyncKind === 'async'
    ? {
      abiKind: rawReturns.abiKind,
      cDecls: [`${opModel.handleType}** out_operation`],
      ...(rawReturns.isOptionalReturn === true ? { isOptional: true } : {}),
    }
    : {
      abiKind: rawReturns.abiKind,
      cDecls: [...(rawReturns.cDecls ?? [])],
      ...(rawReturns.isOptionalReturn === true ? { isOptional: true } : {}),
      ...(rawCAbi.probeEmptyOutput === true ? { probeEmptyOutput: true } : {}),
    };

  const payloadTake = opModel?.payloadTakeSymbol ?? opModel?.symbols?.payloadTake;
  const operationSymbols = asyncKind === 'async'
    ? {
      handleType: opModel.handleType,
      stateType: opModel.stateType,
      poll: opModel.symbols?.poll ?? opModel.pollSymbol,
      take: opModel.symbols?.take ?? opModel.takeSymbol,
      ...(typeof payloadTake === 'string' && payloadTake.length > 0 ? { payloadTake } : {}),
      cancel: opModel.symbols?.cancel ?? opModel.cancelSymbol,
      destroy: opModel.symbols?.destroy ?? opModel.destroySymbol,
      resultKind: opModel.resultKind ?? operationResultKind(rawCAbi, context?.namedTypeModels ?? {}),
      ...(opModel.nullableJson === true ? { nullableJson: true } : {}),
    }
    : undefined;

  const deferredSymbols = isDeferred ? {
    start: opModel.symbols?.start ?? opModel.startSymbol,
    requestTake: opModel.symbols?.requestTake ?? opModel.requestTakeSymbol,
    complete: opModel.symbols?.complete ?? opModel.completeSymbol,
    poll: opModel.symbols?.poll ?? opModel.pollSymbol,
    take: opModel.symbols?.take ?? opModel.takeSymbol,
    cancel: opModel.symbols?.cancel ?? opModel.cancelSymbol,
    destroy: opModel.symbols?.destroy ?? opModel.destroySymbol,
  } : undefined;

  const prototype = asyncKind === 'async'
    ? buildOperationStartPrototype({ model: opModel, cAbi: { ...rawCAbi, cName: cSymbol } })
    : (typeof rawCAbi.prototype === 'string' && rawCAbi.prototype.trim().length > 0 ? rawCAbi.prototype : undefined);

  const resourceLifecycle = resolveMethodResourceLifecycle(context, rawCAbi, paramSource);
  return {
    cSymbol,
    ...(cHeaderBinding ? { header: cHeaderBinding.entry } : {}),
    ...(typeof prototype === 'string' && prototype.trim().length > 0 ? { prototype } : {}),
    contextParameterIndex: typeof rawCAbi.contextParameterIndex === 'number' ? rawCAbi.contextParameterIndex : null,
    parameters,
    returns,
    asyncKind,
    ...(operationSymbols ? { operationSymbols } : {}),
    ...(deferredSymbols ? { deferredSymbols } : {}),
    ...(resourceLifecycle ? { resourceLifecycle } : {}),
  };
}

function resolveMethodResourceLifecycle(context, rawCAbi, allParams) {
  const resourceModels = context?.resourceModels ?? [];
  if (resourceModels.length === 0) return undefined;
  let role = null;
  let resourceName = rawCAbi.resourceLifecycleResourceName ?? null;
  if (rawCAbi.resourceLifecycle === 'create') {
    role = 'create';
    resourceName = resourceName ?? rawCAbi.returns?.resourceName ?? null;
  } else if (rawCAbi.resourceLifecycle === 'destroy') {
    role = 'destroy';
    resourceName = resourceName ?? allParams.find((param) => param.abiKind === 'resource')?.resourceName ?? null;
  } else {
    const resourceParam = allParams.find((param) => param.abiKind === 'resource');
    if (resourceParam) {
      role = 'use';
      resourceName = resourceParam.resourceName ?? null;
    }
  }
  if (!role || !resourceName) return undefined;
  const resourceModel = resourceModels.find((item) => item.name === resourceName);
  if (!resourceModel) return undefined;
  const service = resolvePrimaryService(context);
  const destroyCSymbol = resourceModel.destroyCName
    ?? (resourceModel.lifecycle?.destroy ? service?.functions?.[resourceModel.lifecycle.destroy]?.cSymbol : undefined)
    ?? undefined;
  return {
    role,
    resource: resourceModel.name,
    cType: resourceModel.cType,
    ...(destroyCSymbol ? { destroyCSymbol } : {}),
    ...(resourceModel.ownerCleanupCName ? { ownerCleanupCSymbol: resourceModel.ownerCleanupCName } : {}),
  };
}

/**
 * 从 IDL / emitContext 提取业务方法权限声明（authorizationRoute 与 requires.all / requires.select）。
 */
export function resolveMethodPermissions(context, fn) {
  const service = resolvePrimaryService(context);
  const idlFn = fn?.name ? service?.functions?.[fn.name] : null;
  const attrs = idlFn?.attributes;
  const authorizationRoute = typeof attrs?.authorizationRoute === 'string' && attrs.authorizationRoute.trim().length > 0
    ? attrs.authorizationRoute.trim()
    : undefined;
  const rawRequires = attrs?.requires;
  if (rawRequires && typeof rawRequires === 'object') {
    const all = Array.isArray(rawRequires.all) ? [...new Set(rawRequires.all)].sort(compareText) : [];
    const rawSelect = rawRequires.select;
    const select = rawSelect && typeof rawSelect === 'object' && Array.isArray(rawSelect.cases) && rawSelect.cases.length > 0
      ? {
        parameter: rawSelect.parameter,
        field: rawSelect.field,
        cases: rawSelect.cases
          .map((entry) => ({ value: entry.value, all: [...new Set(entry.all ?? [])].sort(compareText) }))
          .sort((left, right) => compareText(left.value, right.value)),
      }
      : undefined;
    return {
      ...(authorizationRoute ? { authorizationRoute } : {}),
      requires: { all, ...(select ? { select } : {}) },
    };
  }
  const fallbackAll = Array.isArray(fn?.cAbi?.requires) ? [...new Set(fn.cAbi.requires)].sort(compareText) : [];
  return {
    ...(authorizationRoute ? { authorizationRoute } : {}),
    requires: { all: fallbackAll },
  };
}

/**
 * 为 `kind: "resource"` 符号提取完整资源生命周期配对（createCSymbols、destroyCSymbol、ownerCleanupCSymbol）。
 */
export function resolveResourceMetadata(context, owner, model) {
  const resourceModels = context?.resourceModels ?? [];
  const resourceModel = resourceModels.find((item) => (
    (model?.name && item.name === model.name)
    || (owner?.resourceCType && item.cType === owner.resourceCType)
  ));
  const cType = resourceModel?.cType ?? owner?.resourceCType;
  if (typeof cType !== 'string' || cType.length === 0) return undefined;

  const service = resolvePrimaryService(context);
  const createSet = new Set();
  for (const fn of context?.functions ?? []) {
    if (fn?.cAbi?.resourceLifecycle !== 'create') continue;
    const targetName = fn.cAbi.resourceLifecycleResourceName ?? fn.cAbi.returns?.resourceName;
    if (resourceModel && targetName === resourceModel.name) {
      const symbolName = fn.cSymbol ?? fn.cAbi.cName;
      if (typeof symbolName === 'string' && symbolName.length > 0) createSet.add(symbolName);
    }
  }
  const lifecycleCreateSymbol = resourceModel?.lifecycle?.create
    ? service?.functions?.[resourceModel.lifecycle.create]?.cSymbol
    : undefined;
  if (typeof lifecycleCreateSymbol === 'string' && lifecycleCreateSymbol.length > 0) {
    createSet.add(lifecycleCreateSymbol);
  }
  const destroyCSymbol = resourceModel?.destroyCName
    ?? owner?.resourceDestroyCName
    ?? (resourceModel?.lifecycle?.destroy ? service?.functions?.[resourceModel.lifecycle.destroy]?.cSymbol : undefined)
    ?? undefined;
  return {
    cType,
    ...(resourceModel?.cTag ? { cTag: resourceModel.cTag } : {}),
    createCSymbols: [...createSet].sort(compareText),
    ...(destroyCSymbol ? { destroyCSymbol } : {}),
    ...(resourceModel?.ownerCleanupCName ? { ownerCleanupCSymbol: resourceModel.ownerCleanupCName } : {}),
  };
}

/**
 * 解析错误码符号的 binding 引用：存在 C header binding 时核验 `#define <cMacro>`，无 C binding 时挂到模块主非 WASM SDK binding。
 */
export function buildErrorBindingReferences(context, cMacro, bindings, headerSources, { matchingBindings, buildReference }) {
  const sdkBindings = matchingBindings(context, bindings, 'sdk');
  const cHeaderBindings = sdkBindings.filter((binding) => binding.language === 'c' && binding.format === 'header');
  if (cHeaderBindings.length > 0) {
    return cHeaderBindings
      .filter((binding) => headerHasMacroDefine(headerSources.get(binding.id), cMacro))
      .map((binding) => buildReference(binding, cMacro));
  }
  return sdkBindings
    .filter((binding) => binding.format !== 'wasm')
    .map((binding) => buildReference(binding, cMacro));
}

/**
 * 为业务单元的 `context.errors` 生成 `kind: "error"` 符号清单（结合 `context.moduleBase` 计算负错误码）。
 */
export function buildModuleErrorSymbols(context, bindings, headerSources, helpers) {
  const errors = Array.isArray(context?.errors) ? context.errors : [];
  if (errors.length === 0) return [];
  const moduleBase = typeof context.moduleBase === 'number' ? context.moduleBase : 0;
  const serviceTargetSupport = resolveServiceTargetSupport(context);
  const symbols = [];
  for (const err of errors) {
    if (!err || typeof err.name !== 'string' || !Number.isInteger(err.value)) continue;
    const cMacro = typeof context.cErrorMacro === 'function'
      ? context.cErrorMacro(err)
      : `OFSN_${String(context.moduleName).toUpperCase()}_ERR_${err.name}`;
    const references = buildErrorBindingReferences(context, cMacro, bindings, headerSources, helpers);
    if (references.length === 0) continue;
    const summary = typeof err.message === 'string' && err.message.trim().length > 0 ? err.message.trim() : undefined;
    symbols.push({
      id: `ofsl:${context.moduleName}:error:${cMacro}`,
      kind: 'error',
      name: cMacro,
      owner: `${context.moduleName}.errors`,
      ...(summary ? { summary } : {}),
      ...(serviceTargetSupport ? { targetSupport: structuredClone(serviceTargetSupport) } : {}),
      error: {
        module: context.moduleName,
        cMacro,
        code: -(moduleBase + err.value),
      },
      bindings: references,
    });
  }
  return symbols;
}
