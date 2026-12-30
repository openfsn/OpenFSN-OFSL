import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const registry = readJson('ofsl/registry/modules.json');
const activeUnits = registry.sdkCompositions.ofstd.contractUnits;
const inventory = buildProjectionInventory();

test('v2 TypeScript 受控 render 保持 220 个方法的 direct return 与 named result 边界', () => {
  assert.deepEqual(activeUnits, [
    'foundation', 'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections', 'time',
    'deterministic_random', 'atomic', 'synchronization', 'execution', 'debug',
  ]);
  assert.equal(inventory.methods.length, 220);

  const directScalars = inventory.methods.filter((entry) => (
    entry.cAbi.returns.abiKind === 'scalar' && entry.cAbi.explicitOutParams.length === 0
  ));
  const singleOutResults = inventory.methods.filter((entry) => entry.cAbi.explicitOutParams.length === 1);
  const multipleOutResults = inventory.methods.filter((entry) => entry.cAbi.explicitOutParams.length > 1);
  assert.equal(directScalars.length, 51);
  assert.equal(singleOutResults.length, 9);
  assert.equal(multipleOutResults.length, 6);

  assert.deepEqual(
    singleOutResults
      .map(({ unit, name, cAbi }) => `${unit}/${name}:{${cAbi.explicitOutParams[0].name}}`)
      .sort(),
    [
      'math/elementaryBinary:{payload}',
      'math/elementaryUnary:{payload}',
      'math/unary:{payload}',
      'numeric/clamp:{payload}',
      'numeric/compare:{order}',
      'numeric/convert:{payload}',
      'numeric/parse:{payload}',
      'numeric/unary:{payload}',
      'text_codec/utf8DecodeNext:{packed}',
    ],
    '单显式 out 必须继续投影为 named result，不能与 direct scalar 混同',
  );

  for (const entry of inventory.methods) {
    const { fn, cAbi, ownerSource } = entry;
    const resultModel = fn.sdkSignatureModel.resultModel;
    if (cAbi.explicitOutParams.length > 0) {
      assert.ok(resultModel, `${entry.unit}/${entry.name}: 显式 out 缺少 named result`);
      assert.deepEqual(
        resultModel.fields.map((field) => field.name),
        cAbi.explicitOutParams.map((field) => field.name),
        `${entry.unit}/${entry.name}: named result 字段漂移`,
      );
      assert.equal(fn.sdkSignatureModel.tsReturnType, resultModel.name);
    } else {
      assert.equal(resultModel, null, `${entry.unit}/${entry.name}: direct return 不得生成 named result`);
    }
    assert.match(ownerSource, new RegExp(`async\\s+${escapeRegExp(fn.method)}\\s*\\(`),
      `${entry.unit}/${entry.name}: 真实 owner render 未发射 public method`);
    assert.ok(ownerSource.includes(`): Promise<${fn.sdkSignatureModel.tsReturnType}> {`),
      `${entry.unit}/${entry.name}: 真实 owner render 未发射冻结 return type`);
  }
});

test('v2 shared vector 成功值形状与真实生成的 TS public return 一致', () => {
  const mismatches = [];
  let checked = 0;
  for (const unit of activeUnits) {
    const vectorPath = vectorPathForUnit(unit);
    if (vectorPath === null) continue;
    for (const vector of readJson(vectorPath)) {
      if (vector.expect?.error || vector.scenario || !Object.hasOwn(vector.expect ?? {}, 'value')) continue;
      const method = inventory.byPhysicalMethod.get(`${unit}/${vector.method}`);
      if (!method) continue;
      checked += 1;
      const projected = projectedReturnShape(method);
      const observed = valueShape(vector.expect.value);
      if (!shapeMatches(projected, observed)) {
        mismatches.push(`${unit}/${vector.id}: ${projected} != ${observed}`);
      }
    }
  }

  assert.equal(checked, 254);
  assert.deepEqual(mismatches, []);

  const nativeTimeAdapter = readText('tests/time/native/cpp_main.cpp');
  assert.doesNotMatch(nativeTimeAdapter, /jl::object\(\{\{"order"/u,
    'Time Native JSON-line adapter 不得把 direct int32 return 包成 named result');
  assert.equal(
    nativeTimeAdapter.match(/return jl::successJson\(jl::JsonValue::number\(std::to_string\(order\)\)\);/gu)?.length,
    2,
    'durationCompare/instantCompare 必须与 TS public scalar 观察形状一致',
  );
});

function buildProjectionInventory() {
  const packagePlan = loadOfslPackagePlan({ rootDir: root });
  const methods = [];
  const byPhysicalMethod = new Map();
  for (const unit of activeUnits) {
    const profile = registry.modules[unit];
    const failures = [];
    const context = buildEmitContext({
      idl: readJson(profile.idl),
      requestedModuleName: unit,
      sdkSurface: profile.sdkSurface,
      sdkTargetIds: profile.sdkTargets,
      deliveryProfile: 'module',
      coreBinding: profile.coreBinding,
      packagePlan,
    }, failures);
    const ownerSources = new Map(context.tsSdkOwnerParts.map((part) => [
      part.owner,
      renderTemplate(
        'generator/templates/ts_sdk/sdk-owner.ejs',
        { ...context, tsSdkOwnerPart: part },
        failures,
      ),
    ]));
    assert.deepEqual(failures, [], `${unit}: v2 TS controlled render failures`);
    for (const part of context.tsSdkOwnerParts) {
      for (const fn of part.functions) {
        const entry = {
          unit,
          name: fn.name,
          fn,
          cAbi: fn.cAbi,
          types: context.namedTypeModels,
          ownerSource: ownerSources.get(part.owner),
        };
        methods.push(entry);
        byPhysicalMethod.set(`${unit}/${fn.name}`, entry);
      }
    }
  }
  return { methods, byPhysicalMethod };
}

function projectedReturnShape(entry) {
  if (entry.cAbi.explicitOutParams.length > 0) return 'object';
  if (entry.cAbi.returns.abiKind === 'scalar') return entry.cAbi.returns.isOptionalReturn ? 'optional:scalar' : 'scalar';
  if (entry.cAbi.returns.abiKind === 'utf8_json') {
    const shape = logicalTypeShape(entry.cAbi.returns.logicalType, entry.types);
    return entry.cAbi.returns.isOptionalReturn ? `optional:${shape}` : shape;
  }
  if (entry.cAbi.returns.abiKind === 'string') return 'scalar';
  return entry.cAbi.returns.abiKind;
}

function logicalTypeShape(typeRef, types) {
  const type = typeRef?.type;
  if (type === 'array' || type === 'set') return 'array';
  if (type === 'map') return 'object';
  if (type === 'optional') return `optional:${logicalTypeShape(typeRef.item, types)}`;
  if (types[type]?.kind === 'struct') return 'object';
  if (types[type]?.kind === 'enum') return 'scalar';
  return ['bool', 'int32', 'uint32', 'int64', 'uint64', 'float32', 'float64', 'string'].includes(type)
    ? 'scalar'
    : type;
}

function valueShape(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value !== 'object') return 'scalar';
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0].startsWith('$ofsl') ? 'scalar' : 'object';
}

function shapeMatches(projected, observed) {
  if (!projected.startsWith('optional:')) return projected === observed;
  return observed === 'null' || projected.slice('optional:'.length) === observed;
}

function vectorPathForUnit(unit) {
  const fileName = unit === 'deterministic_random' ? 'deterministic-random' : unit;
  const relativePath = `tests/modules/ofstd/vectors/${fileName}.json`;
  return existsSync(resolve(root, relativePath)) ? relativePath : null;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function readJson(relativePath) {
  return JSON.parse(readFileSync(resolve(root, relativePath), 'utf8'));
}

function readText(relativePath) {
  return readFileSync(resolve(root, relativePath), 'utf8');
}
