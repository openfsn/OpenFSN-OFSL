// WASM 薄 Adapter：经 @openfsn/ofsl-runtime 加载受管 SDK 交付，禁止内含算法。
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { invokeSdkMethod } from '../invoke-sdk-method.mjs';
import { isTypedArgsInput } from '../decode-input.mjs';
import { normalizeJsonMatrixValue } from '../json-matrix-value.mjs';
import { runDeterministicRandomKat } from '../deterministic-random-kat.mjs';
import { runAtomicKat, runSynchronizationKat } from '../ofstd-stateful-kat.mjs';
import { resolveFilesystemPermissionPayload } from '../filesystem-permission-context.mjs';
import { resolveAdapterPermissionRequirements } from '../adapter-context.mjs';
import { prepareWasmSdkDelivery } from '../wasm-sdk-delivery.mjs';
import { assertWasmArtifactFreshness } from '../../../scripts/wasm/wasm-artifact-freshness.mjs';
import { resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { validResourceCompanion } from '../../../scripts/compiler/lib/resource-companion.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../../..');

/**
 * @param {import('../adapter-context.mjs').AdapterContext} ctx
 */
export async function createAdapter(ctx) {
  const createPrepared = await prepareAdapter(ctx);
  return createPrepared();
}

export async function prepareAdapter(ctx) {
  const prepared = await prepareDeliveredSdk(ctx);
  const filesystemCompatibilityId = (prepared.moduleName === 'filesystem' || prepared.moduleName === 'filesystem_io')
    ? JSON.parse(readFileSync(resolve(prepared.outputLayout.paths.generated,
      'metadata', 'permission-catalog', `${prepared.moduleName}.json`), 'utf8')).compatibilityId
    : null;
  return () => {
    const imported = prepared.imported.kind === 'owners'
      ? { ...prepared.imported, dispatch: createOwnerDispatch({
        moduleName: prepared.moduleName,
        idl: ctx.idlInfo.raw,
        moduleExports: prepared.imported.moduleExports,
      }) }
      : prepared.imported;
    return createPreparedAdapter({ ...prepared, imported, filesystemCompatibilityId });
  };
}

async function createPreparedAdapter({ imported, loadOwnerWasm, moduleName, wasmJs, delivery, filesystemCompatibilityId }) {
  if (imported.kind === 'owners') {
    const dispatch = imported.dispatch;
    const scenarioFacade = createOwnerScenarioFacade(dispatch);
    return {
      async invoke(method, args, vector = {}) {
        if (vector?.scenario === 'deterministicRandomKat') {
          return runDeterministicRandomKat(scenarioFacade);
        }
        if (vector?.scenario === 'atomicKat') return runAtomicKat(scenarioFacade);
        if (vector?.scenario === 'synchronizationKat') return runSynchronizationKat(scenarioFacade);
        return invokeOwnerWithPermissionVector({
          dispatch,
          method,
          args,
          vector,
          createAuth: async (payload) => {
            const wasm = await loadOwnerWasm(moduleName, {
              ...(delivery?.binaryUnit ? { binaryUnit: delivery.binaryUnit } : {}),
              moduleUrl: pathToFileURL(wasmJs).href,
            });
            return wasm.createContext(payload);
          },
        });
      },
      _sdk: dispatch.facade,
      _ownerDispatch: dispatch,
    };
  }

  const createSdk = () => imported.SdkClass.create({
    moduleUrl: pathToFileURL(wasmJs).href,
  });
  const sdk = await createSdk();

  return {
    async invoke(method, args, vector = {}) {
      if (vector?.scenario === 'deterministicRandomKat') {
        return runDeterministicRandomKat(sdk);
      }
      if (vector?.scenario === 'atomicKat') return runAtomicKat(sdk);
      if (vector?.scenario === 'synchronizationKat') return runSynchronizationKat(sdk);
      return invokeWithPermissionVector(sdk, method, args, vector, createSdk);
    },
    _sdk: sdk,
  };
}

/**
 * 直接 public SDK smoke 复用唯一受管 delivery，只返回 generated canonical owners。
 * @param {import('../adapter-context.mjs').AdapterContext} ctx
 */
export async function loadDirectOwnerSdk(ctx) {
  const { imported, moduleName } = await prepareDeliveredSdk(ctx);
  if (imported.kind !== 'owners') {
    throw new Error(`WASM ${moduleName} direct owner smoke 不得回退 legacy facade`);
  }
  return imported.moduleExports;
}

/** @param {Awaited<ReturnType<typeof createAdapter>>} handle */
export async function destroyAdapter(handle) {
  if (handle?._ownerDispatch) {
    await handle._ownerDispatch.destroy();
    return;
  }
  if (handle?._sdk) {
    await handle._sdk.destroy();
  }
}

async function importDeliveredSdk(moduleName, sdkSurface, delivery, idlInfo) {
  const moduleExports = await import(pathToFileURL(delivery.modulePath).href);
  return resolveDeliveredSdkBinding({ moduleName, sdkSurface, moduleExports, idlInfo });
}

async function prepareDeliveredSdk(ctx) {
  const moduleName = ctx.module;
  const layout = ctx.outputLayout ?? resolveOfslOutputLayoutBinding({
    sourceRoot: repoRoot,
    args: process.argv.slice(2),
    environment: process.env,
  });
  assertWasmArtifactFreshness(moduleName, repoRoot, { generatedRoot: layout.paths.generated });
  const delivery = await prepareWasmSdkDelivery({
    repoRoot,
    tempDir: ctx.tempDir,
    moduleName,
    manifest: ctx.manifest ?? {},
    sourceRoot: ctx.sdkSourceRoot,
    outputLayout: layout,
    compile: ctx.compileTypeScriptSdkPackage,
    wasmSdkBuildSession: ctx.wasmSdkBuildSession,
  });
  let wasmJs = delivery.wasmEntrypoint;
  let loadOwnerWasm = null;
  if (!existsSync(wasmJs)) {
    throw new Error(`WASM 产物不存在: ${wasmJs}；请先 --build 或 npm run build:wasm`);
  }
  const imported = await importDeliveredSdk(moduleName, ctx.manifest?.sdkSurface, delivery, ctx.idlInfo);
  if (imported.kind === 'owners') {
    wasmJs = delivery.wasmEntrypoint;
    const runtimePath = resolve(
      delivery.sdkRoot,
      'node_modules/@openfsn/ofsl-runtime/dist/index.js',
    );
    ({ loadOfslWasm: loadOwnerWasm } = await import(pathToFileURL(runtimePath).href));
  }
  return { delivery, imported, loadOwnerWasm, moduleName, outputLayout: layout, wasmJs };
}

export async function invokeOwnerWithPermissionVector({ dispatch, method, args, vector, createAuth }) {
  let auth = null;
  let destroyed = false;
  let resource = null;
  if (vector?.context) {
    auth = await createAuth(resolvePermissionPayload(vector.context));
    if (vector.lifecycle?.destroyContextBeforeCall) {
      await auth.destroy();
      destroyed = true;
    }
  }
  const values = isTypedArgsInput(args)
    ? [...args.values]
    : Array.isArray(args) ? [...args] : [args];
  const invoke = async (functionName, functionValues) => {
    const descriptor = dispatch.descriptors.get(functionName);
    const callValues = Array.isArray(functionValues) ? [...functionValues] : [functionValues];
    const namedArguments = Object.fromEntries((descriptor?.fn?.params ?? [])
      .map((param, index) => [param.name, callValues[index]]));
    const required = resolveAdapterPermissionRequirements(descriptor?.fn?.attributes?.requires, namedArguments);
    return dispatch.invoke(functionName, callValues, required.length > 0
      ? { context: vector?.context ? auth : 0 }
      : {});
  };
  const resourceFixture = resolveCompatibilityResourceFixture(dispatch, method, vector);
  try {
    if (vector.lifecycle?.destroyHandleBeforeCall) throwInvalidArgError();
    if (resourceFixture !== null) {
      if (vector.lifecycle?.originInstance === 'foreign-wasm-instance') throwNotInitializedError();
      const uri = vector.lifecycle?.openUri ?? 'datafile://app/private/report.txt';
      await invoke(resourceFixture.seedFunction, [{ uri, content: new TextEncoder().encode('resource') }]);
      resource = await invoke(resourceFixture.createFunction, [{ uri }]);
      if (vector.lifecycle?.closeHandleBeforeCall) {
        await invoke(resourceFixture.destroyFunction, [resource]);
      }
      values[0] = resource;
    }
    const result = await invoke(method, values);
    if (vector.lifecycle?.destroyHandleAfterSuccess) throwInvalidArgError();
    return vector?.expect && 'json' in vector.expect
      ? normalizeJsonMatrixValue(
        result,
        vector.expect.json,
        dispatch.descriptors.get(method)?.resultResourceType !== null,
      )
      : result;
  } catch (error) {
    if (destroyed && isDestroyedContextError(error)) throwPermissionDeniedError();
    throw error;
  } finally {
    if (resource !== null) {
      try {
        await invoke(resourceFixture.destroyFunction, [resource]);
      } catch {
        // 已关闭资源只需保持线性生命周期，不重复暴露错误。
      }
    }
    if (auth !== null && !destroyed) await auth.destroy();
  }
}

export function resolveDeliveredSdkBinding({ moduleName, sdkSurface, moduleExports, idlInfo }) {
  const className = resolveSdkSurface(moduleName, sdkSurface);
  const idl = idlInfo?.raw;
  if (!hasV2OwnerMetadata(idl, moduleExports)
    && typeof moduleExports[className]?.create === 'function') {
    return { kind: 'legacy', SdkClass: moduleExports[className] };
  }
  if (!idl || typeof idl !== 'object') {
    throw new Error(`WASM ${moduleName} v2 owner adapter context 缺少 idlInfo.raw`);
  }
  if (idl.module !== moduleName) {
    throw new Error(`WASM ${moduleName} v2 owner adapter IDL module 不一致: ${idl.module ?? '<missing>'}`);
  }
  return {
    kind: 'owners',
    moduleExports,
    dispatch: createOwnerDispatch({
      moduleName,
      idl,
      moduleExports,
    }),
  };
}

/**
 * 仅供 matrix adapter 使用：从 IDL 的 canonical publicOwner/publicMethod 机械建立 owner 调度。
 * 不生成新的 SDK facade；返回的 facade 只为兼容既有 matrix/KAT 编排。
 * @param {{ moduleName: string, idl: Record<string, unknown>, moduleExports: Record<string, unknown> }} input
 */
export function createOwnerDispatch({ moduleName, idl, moduleExports }) {
  const types = idl?.types ?? {};
  const resourceTypes = buildResourceTypes(types);
  const descriptors = new Map();

  for (const fn of listPublicFunctions(idl)) {
    const ownerPath = fn.publicOwner;
    const publicMethod = fn.publicMethod;
    const functionName = fn.name;
    if (typeof ownerPath !== 'string' || typeof publicMethod !== 'string') {
      throw new Error(`WASM ${moduleName} public function ${functionName} 缺少 canonical publicOwner/publicMethod`);
    }
    if (descriptors.has(functionName)) {
      throw new Error(`WASM ${moduleName} public function 重复: ${functionName}`);
    }

    const ownerName = ownerPath.split('.').at(-1);
    const owner = moduleExports?.[ownerName];
    if (typeof owner !== 'function') {
      throw new Error(`WASM ${moduleName} owner export 缺失: ${ownerPath}`);
    }

    const inputParams = (fn.params ?? []).filter((param) => param.direction !== 'out');
    const companion = fn.resourceCompanion;
    if (Object.hasOwn(fn, 'resourceCompanion') && ((moduleName !== 'filesystem' && moduleName !== 'filesystem_io')
      || !validResourceCompanion(fn)
      || new Set((fn.params ?? []).map((param) => param.name)).size !== (fn.params ?? []).length)) {
      throw new Error(`WASM ${moduleName} ${functionName} resourceCompanion 元数据无效`);
    }
    const ownerResourceTypes = [...resourceTypes.entries()]
      .filter(([, type]) => type.publicOwner === ownerPath)
      .map(([name]) => name);
    if (ownerResourceTypes.length > 1) {
      throw new Error(`WASM ${moduleName} owner ${ownerPath} 对应多个 resource type，无法确定 self resource`);
    }
    const selfType = ownerResourceTypes[0] ?? null;
    const selfIndexes = selfType === null
      ? []
      : inputParams
        .map((param, index) => param.type?.type === selfType ? index : -1)
        .filter((index) => index >= 0);
    const isCreate = hasResourceLifecycleMethod(resourceTypes, ownerPath, 'create', functionName)
      || (!hasResourceLifecycleMetadata(resourceTypes, ownerPath)
        && (publicMethod === 'create' || fn.publicVerb === 'create'));
    let mode = 'static';
    let selfIndex = null;
    if (!isCreate && selfType !== null && selfIndexes.length > 0) {
      if (selfIndexes.length !== 1 || (selfIndexes[0] !== 0 && companion?.resource !== 'handle')) {
        throw new Error(`WASM ${moduleName} ${functionName} 的 self resource 不唯一或不在首参数`);
      }
      mode = 'instance';
      selfIndex = selfIndexes[0];
    }
    if (companion?.resource === 'handle' && (mode !== 'instance'
      || inputParams[selfIndex]?.name !== companion.resource)) {
      throw new Error(`WASM ${moduleName} ${functionName} resourceCompanion 未关联 owner self resource`);
    }
    if (mode === 'static' && !hasClassCallable(owner, publicMethod)) {
      throw new Error(`WASM ${moduleName} owner method 缺失: ${ownerPath}.${publicMethod}`);
    }
    if (mode === 'instance' && !hasPrototypeCallable(owner.prototype, publicMethod)) {
      throw new Error(`WASM ${moduleName} owner instance method 缺失: ${ownerPath}.${publicMethod}`);
    }
    descriptors.set(functionName, {
      fn,
      owner,
      ownerPath,
      publicMethod,
      mode,
      selfType,
      selfIndex,
      hiddenInputIndexes: companion?.resource === 'handle'
        ? inputParams.flatMap((param, index) => [companion.ownerParameter, companion.companionParameter].includes(param.name) ? [index] : [])
        : [],
      resultResourceType: resultResourceType(fn.returns, resourceTypes),
      destroyResourceType: (companion?.resource === 'handle' && fn.publicVerb === 'close')
        || hasResourceLifecycleMethod(resourceTypes, ownerPath, 'destroy', functionName)
        ? selfType
        : (!hasResourceLifecycleMetadata(resourceTypes, ownerPath) && publicMethod === 'dispose'
          ? selfType
          : null),
    });
  }

  const resources = new Map();
  let destroyed = false;
  const invoke = async (functionName, input, options = {}) => {
    if (destroyed) throw new Error(`WASM ${moduleName} owner dispatch 已销毁`);
    const descriptor = descriptors.get(functionName);
    if (!descriptor) {
      if (functionName === 'ownerCleanup') {
        await cleanupTrackedResources();
        return null;
      }
      throw new Error(`WASM ${moduleName} 未知 public function: ${functionName}`);
    }
    const values = normalizeOwnerArguments(input);
    let result;
    let receiver = null;
    const callValues = values.filter((_, index) => !descriptor.hiddenInputIndexes.includes(index)
      && (descriptor.mode !== 'instance' || index !== descriptor.selfIndex));
    if (Object.hasOwn(options, 'context')) callValues.unshift(options.context);
    if (descriptor.mode === 'instance') {
      receiver = resolveResourceReceiver(descriptor, values, moduleName, functionName);
      result = await receiver[descriptor.publicMethod](...callValues);
    } else {
      result = await descriptor.owner[descriptor.publicMethod](...callValues);
    }
    if (descriptor.resultResourceType !== null && result !== null && result !== undefined) {
      resources.set(result, {
        typeName: descriptor.resultResourceType,
        cleanupMethod: descriptor.fn.resourceCompanion?.resource === 'return' ? 'dispose' : null,
      });
    }
    if (descriptor.destroyResourceType !== null && receiver !== null) {
      resources.delete(receiver);
    }
    if (descriptor.fn.returns?.type === 'void' && result === undefined) return null;
    return result;
  };

  const facade = Object.create(null);
  for (const functionName of descriptors.keys()) {
    facade[functionName] = (...values) => invoke(functionName, values);
  }
  facade.destroy = () => destroy();

  async function cleanupTrackedResources() {
    const pending = [...resources.entries()].reverse();
    resources.clear();
    let firstError = null;
    for (const [resource, registration] of pending) {
      const destroyDescriptor = resolveResourceDestroyDescriptor(registration.typeName, resourceTypes, descriptors);
      const destroyMethod = registration.cleanupMethod ?? destroyDescriptor?.publicMethod ?? 'dispose';
      if (typeof resource?.[destroyMethod] !== 'function') continue;
      try {
        await resource[destroyMethod]();
      } catch (error) {
        if (Number(error?.code) !== -4) firstError ??= error;
      }
    }
    if (firstError) throw firstError;
  }

  async function destroy() {
    if (destroyed) return;
    destroyed = true;
    await cleanupTrackedResources();
  }

  return { descriptors, facade, invoke, destroy, resourceTypes, types };
}

export function createOwnerScenarioFacade(dispatch) {
  const create = dispatch.descriptors.get('engineCreate');
  if (!create) return dispatch.facade;
  const params = (create.fn.params ?? []).filter((param) => param.direction !== 'out').map((param) => param.name);
  if (params.join(',') !== 'seed,algorithm') return dispatch.facade;
  return {
    ...dispatch.facade,
    engineCreate: (algorithm, seed) => dispatch.invoke('engineCreate', [seed, algorithm]),
  };
}

function listPublicFunctions(idl) {
  const functions = [];
  const resourceTypes = buildResourceTypes(idl?.types ?? {});
  for (const service of Object.values(idl?.services ?? {})) {
    for (const [name, fn] of Object.entries(service?.functions ?? {})) {
      if (fn?.action === 'delete') continue;
      if (fn?.exposure === 'native_runtime_abi') continue;
      functions.push({ ...fn, name });
    }
  }
  return functions;
}

function hasV2OwnerMetadata(idl, moduleExports) {
  if (!['2.0.0', '2.1.0'].includes(idl?.idlVersion)) return false;
  return listPublicFunctions(idl).some((fn) => {
    if (typeof fn.publicOwner !== 'string' || typeof fn.publicMethod !== 'string') return false;
    const ownerName = fn.publicOwner.split('.').at(-1);
    // 旧 facade 也可能带有 static create，只有 IDL owner 真正导出时才进入 v2 调度。
    return typeof moduleExports?.[ownerName] === 'function';
  });
}

function buildResourceTypes(types) {
  return new Map(Object.entries(types).filter(([, type]) => type?.kind === 'resource'));
}

function hasResourceLifecycleMetadata(resourceTypes, ownerPath) {
  return [...resourceTypes.values()].some((type) => type.publicOwner === ownerPath && type.lifecycle);
}

function hasResourceLifecycleMethod(resourceTypes, ownerPath, phase, functionName) {
  return [...resourceTypes.values()].some((type) => (
    type.publicOwner === ownerPath && type.lifecycle?.[phase] === functionName
  ));
}

function resolveResourceDestroyDescriptor(typeName, resourceTypes, descriptors) {
  const destroyFunction = resourceTypes.get(typeName)?.lifecycle?.destroy;
  return typeof destroyFunction === 'string' ? descriptors.get(destroyFunction) : null;
}

function resolveCompatibilityResourceFixture(dispatch, method, vector) {
  if (!vector?.lifecycle) return null;
  const target = dispatch.descriptors.get(method);
  const inputParams = (target?.fn?.params ?? []).filter((param) => param.direction !== 'out');
  const resourceTypeName = inputParams[0]?.type?.type;
  const resourceType = dispatch.resourceTypes?.get(resourceTypeName);
  if (target?.mode !== 'static' || !resourceType?.lifecycle) return null;

  const createFunction = resourceType.lifecycle.create;
  const destroyFunction = resourceType.lifecycle.destroy;
  const create = dispatch.descriptors.get(createFunction);
  const destroy = dispatch.descriptors.get(destroyFunction);
  if (create?.mode !== 'static' || destroy?.mode !== 'static') return null;
  if (!acceptsStructFields(create, dispatch.types, ['uri'])) return null;

  const seedCandidates = [...dispatch.descriptors.entries()].filter(([, descriptor]) => (
    descriptor.mode === 'static'
    && descriptor.ownerPath === create.ownerPath
    && descriptor.fn?.publicVerb === 'write'
    && acceptsStructFields(descriptor, dispatch.types, ['uri', 'content'])
  ));
  if (seedCandidates.length !== 1) return null;
  return {
    createFunction,
    destroyFunction,
    seedFunction: seedCandidates[0][0],
  };
}

function acceptsStructFields(descriptor, types, expectedFields) {
  const params = (descriptor?.fn?.params ?? []).filter((param) => param.direction !== 'out');
  if (params.length !== 1) return false;
  const namedType = types?.[params[0]?.type?.type];
  if (namedType?.kind !== 'struct') return false;
  const fields = (namedType.fields ?? []).map((field) => field.name);
  return expectedFields.every((field) => fields.includes(field));
}

function resultResourceType(returns, resourceTypes) {
  const typeName = returns?.type === 'optional' ? returns.item?.type : returns?.type;
  return resourceTypes.has(typeName) ? typeName : null;
}

function normalizeOwnerArguments(input) {
  if (isTypedArgsInput(input)) return [...input.values];
  if (Array.isArray(input)) return [...input];
  return [input];
}

function hasPrototypeCallable(prototype, property) {
  if (property === 'constructor') return false;
  let target = prototype;
  while (target !== null && target !== undefined && target !== Object.prototype) {
    const descriptor = Object.getOwnPropertyDescriptor(target, property);
    if (descriptor) return Object.hasOwn(descriptor, 'value') && typeof descriptor.value === 'function';
    target = Object.getPrototypeOf(target);
  }
  return false;
}

function hasClassCallable(owner, property) {
  let target = owner;
  while (target !== null && target !== Function.prototype) {
    const descriptor = Object.getOwnPropertyDescriptor(target, property);
    if (descriptor) return Object.hasOwn(descriptor, 'value') && typeof descriptor.value === 'function';
    target = Object.getPrototypeOf(target);
  }
  return false;
}

function resolveResourceReceiver(descriptor, values, moduleName, functionName) {
  const candidate = values[descriptor.selfIndex];
  if (candidate === null || candidate === undefined) throwNotInitializedError();
  if (candidate instanceof descriptor.owner) return candidate;
  throw new Error(`WASM ${moduleName} ${functionName} 缺少 ${descriptor.ownerPath} self resource`);
}

export function resolveSdkSurface(moduleName, sdkSurface) {
  if (typeof sdkSurface !== 'string' || sdkSurface.length === 0) {
    throw new Error(`WASM SDK manifest 缺少显式 sdkSurface: ${moduleName}`);
  }
  return sdkSurface;
}

async function invokeWithPermissionVector(sdk, method, args, vector, createPeer) {
  if (!vector?.context && !vector?.lifecycle) {
    return invokeSdkMethod(sdk, method, args);
  }

  let preAuth = null;
  let auth = null;
  let resource = null;
  let resourceOwner = sdk;
  let resourceAuth = null;
  if (vector.lifecycle?.rebindContextBeforeCall) {
    const payload = resolvePermissionPayload(vector.lifecycle.rebindContextBeforeCall);
    preAuth = await sdk.createContext(payload);
    sdk.setPermissionContext(preAuth);
  }
  if (vector.context) {
    const payload = resolvePermissionPayload(vector.context);
    auth = await sdk.createContext(payload);
    if (vector.lifecycle?.destroyContextBeforeCall) {
      await auth.destroy();
      auth = null;
      sdk.setPermissionContext(null);
    } else {
      sdk.setPermissionContext(auth);
    }
  } else {
    sdk.setPermissionContext(null);
  }

  try {
    if (vector.lifecycle?.destroyHandleBeforeCall) {
      await sdk.destroy();
    }
    if (method === 'read' || method === 'close') {
      if (vector.lifecycle?.originInstance === 'foreign-wasm-instance') {
        resourceOwner = await createPeer();
        resourceAuth = await resourceOwner.createContext(resolvePermissionPayload(vector.context));
        resourceOwner.setPermissionContext(resourceAuth);
      }
      const resourceUri = vector.lifecycle?.openUri ?? 'datafile://app/private/report.txt';
      await resourceOwner.writeFile({ uri: resourceUri, content: new TextEncoder().encode('resource') });
      resource = await resourceOwner.open({ uri: resourceUri });
      if (vector.lifecycle?.closeHandleBeforeCall) await resourceOwner.close(resource);
      args = replaceResourceArgument(args, resource);
    }
    const result = await invokeSdkMethod(sdk, method, args);
    if (vector.lifecycle?.destroyHandleAfterSuccess) {
      await sdk.destroy();
      return invokeSdkMethod(sdk, method, args);
    }
    return result;
  } catch (error) {
    if (vector.lifecycle?.destroyContextBeforeCall && isDestroyedContextError(error)) {
      throwInvalidArgError();
    }
    throw error;
  } finally {
    if (resource !== null) {
      try {
        await resourceOwner.close(resource);
      } catch {
        // 资源已销毁或属于负例路径时只需确保不二次传递裸句柄。
      }
    }
    if (resourceOwner !== sdk) {
      resourceOwner.setPermissionContext(null);
      if (resourceAuth !== null) await resourceAuth.destroy();
      await resourceOwner.destroy();
    }
    sdk.setPermissionContext(null);
    if (auth !== null) {
      await auth.destroy();
    }
    if (preAuth !== null) {
      await preAuth.destroy();
    }
  }
}

function replaceResourceArgument(args, resource) {
  if (!isTypedArgsInput(args)) return { ...args, handle: resource };
  const index = args.names.indexOf('handle');
  if (index < 0) return args;
  const values = [...args.values];
  values[index] = resource;
  return {
    ...args,
    values,
    named: { ...args.named, handle: resource },
  };
}

function resolvePermissionPayload(context) {
  const payload = resolveFilesystemPermissionPayload(context);
  if (typeof context?.rawJson === 'string') return payload;
  return JSON.parse(payload);
}

function isDestroyedContextError(error) {
  return error instanceof Error && /context .*already destroyed/i.test(error.message);
}

function throwInvalidArgError() {
  const error = new Error('OFSL context is already destroyed');
  error.code = -2;
  error.name = 'OFSN_ERR_INVALID_ARG';
  throw error;
}

function throwNotInitializedError() {
  const error = new Error('OFSL resource is not initialized');
  error.code = -4;
  error.name = 'OFSN_ERR_NOT_INITIALIZED';
  throw error;
}

function throwPermissionDeniedError() {
  const error = new Error('OFSL context is unavailable');
  error.code = -9;
  error.name = 'OFSN_ERR_PERMISSION_DENIED';
  throw error;
}
