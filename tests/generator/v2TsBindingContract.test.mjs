import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { generatorPrimitiveDescriptor } from '../../scripts/generator/lib/primitive-type-projection.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { readCanonicalTargetReadback } from '../migration/v2/targetReadbackModel.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const registry = readJson('ofsl/registry/modules.json');
const activeUnits = registry.sdkCompositions.ofstd.contractUnits;

test('v2 TypeScript resource 句柄只保留 owner 分片内部 liveHandle', () => {
  for (const moduleName of activeUnits) {
    const { context, source } = renderUnit(moduleName);
    if (!context.tsSdkOwnerParts.some((part) => part.resource)) continue;
    assert.match(source, /private liveHandle: OfslHandle/u, `${moduleName}: resource owner must keep a private live handle`);
    assert.doesNotMatch(source, /get nativeHandle\s*\(/u, `${moduleName}: native handle getter must not be public`);
    assert.doesNotMatch(source, /\.nativeHandle\b/u, `${moduleName}: generated method must not read public nativeHandle`);
  }
});

test('active OFSTD 158 methods 的跨 owner resource graph 只复用本 WASM module identity', () => {
  const scan = scanActiveOfstdOwnerGraph();
  assert.equal(scan.methodCount, 158, 'active OFSTD generatedCoreAnchor method count drift');
  assert.deepEqual(scan.crossOwnerEdges, [
    'execution.taskGetFuture:param:task:execution.Task',
    'execution.taskSubmit:param:callback:execution.Callback',
    'execution.taskSubmit:param:executor:execution.Executor',
    'execution.taskSubmit:param:token:execution.CancellationToken',
    'execution.threadCreate:param:callback:execution.Callback',
    'synchronization.conditionCreate:param:mutex:synchronization.Mutex',
    'synchronization.conditionWait:param:mutex:synchronization.Mutex',
  ]);
  assert.equal(scan.resourceReturns, 19, 'active OFSTD resource return count drift');
  assert.equal(scan.ownerCreationPoints, 15, 'active OFSTD owner identity creation point count drift');

  for (const moduleName of activeUnits) {
    const { context, source } = renderUnit(moduleName);
    if (!context.tsSdkOwnerParts.some((part) => part.resource)) continue;
    assert.match(source, /type OfslOwnerToken = OfslWasmModule;/u,
      `${moduleName}: owner identity must be the loaded WASM module facade`);
    assert.doesNotMatch(source, /const ownerToken[^\n]*\{ live: true \}/u,
      `${moduleName}: factory must not allocate a per-resource owner token`);
    assert.doesNotMatch(source, /const ownerToken[^\n]*\.ownerToken/u,
      `${moduleName}: static cross-owner calls must not trust the first resource identity`);
    assert.match(source, /const ownerToken: OfslOwnerToken = wasm;/u,
      `${moduleName}: resource calls must derive identity from the module used for the ABI call`);
  }
});

test('v2 TypeScript only emits null branches for genuinely optional returns', () => {
  const { source } = renderUnit('collections');
  const optional = methodBody(source, 'peek');
  const nonOptional = methodBody(source, 'size');
  assert.match(optional, /return raw === null \? null : decodeOfslCanonicalJson/u,
    'Deque.peek optional value must preserve the presence branch');
  assert.doesNotMatch(nonOptional, /return result === null \? null/u,
    'Deque.size non-optional scalar must not return null');
  assert.doesNotMatch(nonOptional, /return raw === null \? null/u,
    'Deque.size non-optional scalar must not emit a buffer null branch');
});

test('v2 TypeScript bool result descriptor follows the int32_t C ABI carrier width', () => {
  const boolDescriptor = generatorPrimitiveDescriptor('bool');
  assert.equal(boolDescriptor?.cType, 'int32_t');
  assert.equal(boolDescriptor?.width, 32);
  const { source } = renderUnit('execution');
  assert.match(source, /name: 'supported', kind: 'bool', width: 32, signed: false/u,
    'explicit bool output must allocate and read a four-byte C ABI slot');
});

function renderUnit(moduleName) {
  const profile = registry.modules[moduleName];
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(profile.idl),
    requestedModuleName: moduleName,
    sdkSurface: profile.sdkSurface,
    sdkTargetIds: profile.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: profile.coreBinding,
  }, failures);
  const barrel = renderTemplate('generator/templates/ts_sdk/sdk.ejs', context, failures);
  const owners = context.tsSdkOwnerParts.map((part) => renderTemplate(
    'generator/templates/ts_sdk/sdk-owner.ejs',
    { ...context, tsSdkOwnerPart: part },
    failures,
  ));
  assert.deepEqual(failures, [], `${moduleName}: v2 TS render failures`);
  return { context, source: [barrel, ...owners].join('\n') };
}

function methodBody(source, methodName) {
  const declaration = new RegExp(`(?:^|\\n)\\s*(?:static\\s+)?async ${methodName}\\s*\\(`, 'u').exec(source);
  assert.ok(declaration, `missing generated method ${methodName}`);
  const opening = source.indexOf('{', declaration.index + declaration[0].length);
  assert.notEqual(opening, -1, `${methodName}: missing method body`);
  let depth = 0;
  for (let index = opening; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(opening, index + 1);
    }
  }
  throw new Error(`${methodName}: unterminated method body`);
}

function scanActiveOfstdOwnerGraph() {
  const { rows } = readCanonicalTargetReadback({ root });
  const ofstdUnits = new Set(activeUnits);
  const activeMethods = rows.filter((row) => ofstdUnits.has(row.rowId.split(':', 1)[0])
    && typeof row.generatedCoreAnchor === 'string');
  const crossOwnerEdges = [];
  let resourceReturns = 0;
  let ownerCreationPoints = 0;

  for (const row of activeMethods) {
    const moduleName = row.rowId.split(':', 1)[0];
    const functionName = row.generatedCoreAnchor.split('::').at(-1);
    const idl = readJson(`ofsl/idl/${moduleName}/${moduleName}.json`);
    const fn = Object.values(idl.services)[0].functions[functionName];
    assert.ok(fn, `${moduleName}.${functionName}: generatedCoreAnchor must resolve to IDL function`);
    const resourceOwner = (typeRef) => {
      const type = idl.types?.[typeRef?.type];
      return type?.kind === 'resource' ? type.publicOwner : null;
    };
    const resourceParams = (fn.params ?? [])
      .map((param) => ({ name: param.name, owner: resourceOwner(param.type) }))
      .filter((param) => param.owner !== null);
    for (const param of resourceParams) {
      if (param.owner !== fn.publicOwner) {
        crossOwnerEdges.push(`${moduleName}.${functionName}:param:${param.name}:${param.owner}`);
      }
    }
    const returnedOwner = resourceOwner(fn.returns);
    if (returnedOwner !== null) {
      resourceReturns += 1;
      if (resourceParams.length === 0) ownerCreationPoints += 1;
      if (returnedOwner !== fn.publicOwner) {
        crossOwnerEdges.push(`${moduleName}.${functionName}:return:${returnedOwner}`);
      }
    }
  }

  return {
    methodCount: activeMethods.length,
    crossOwnerEdges: crossOwnerEdges.sort(),
    resourceReturns,
    ownerCreationPoints,
  };
}

function readJson(relativePath) {
  return JSON.parse(readFileSync(resolve(root, relativePath), 'utf8'));
}
