import assert from 'node:assert/strict';
import { readJson } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { test } from 'node:test';

import {
  buildLogicalType,
  derivePublicTypes,
} from '../../scripts/generator/lib/logical-type-model.mjs';
import { buildEmitContext, resolveAbiKind } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

test('json_value 必须映射到双轨公共类型并使用 UTF-8 JSON carrier', () => {
  const failures = [];
  const logicalType = buildLogicalType({ type: 'json_value' }, {
    failures,
    path: 'payload',
  });

  assert.deepEqual(failures, []);
  assert.deepEqual(logicalType, { type: 'json_value' });
  assert.deepEqual(
    derivePublicTypes(logicalType, {}, ['ts', 'cpp_sdk']),
    { ts: 'JsonValue', cpp_sdk: '::openfsn::JsonValue' },
  );
  assert.equal(resolveAbiKind(logicalType), 'utf8_json');
});

test('完整 emit context 必须将 json_value 视为无依赖的共享公共类型', () => {
  const failures = [];
  const context = buildEmitContext({
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
    idl: {
      encoding: { composite: 'utf8_json' },
      errors: { values: [] },
      idlVersion: '2.0.0',
      module: 'json_value_probe',
      namespace: 'ofsl.json_value_probe',
      types: {},
      services: {
        Probe: {
          functions: {
            echo: {
              action: 'move',
              attributes: { async: false, requires: [], thread_safe: true },
              cSymbol: 'ofsn_json_value_probe_get',
              errors: [],
              exposure: 'portable_api',
              generatedCoreAnchor: 'ofsl::json_value_probe::echo',
              params: [{ name: 'payload', type: { type: 'json_value' } }],
              publicMethod: 'get',
              publicOwner: 'json_value_probe.Probe',
              publicSubject: 'json_value_probe',
              publicVerb: 'get',
              returns: { type: 'json_value' },
            },
          },
        },
      },
    },
    requestedModuleName: 'json_value_probe',
    sdkSurface: 'JsonValueProbe',
    sdkTargetIds: ['cpp_sdk', 'ts'],
  }, failures);

  assert.deepEqual(failures, []);
  assert.equal(context.functions[0].cAbi.params[0].abiKind, 'utf8_json');
  assert.equal(context.functions[0].cAbi.params[0].publicTypes.ts, 'JsonValue');
  assert.equal(context.functions[0].cAbi.params[0].publicTypes.cpp_sdk, '::openfsn::JsonValue');
});

test('TypeScript DTO sidecar 为嵌套 JsonValue 字段导入 runtime 类型', () => {
  const failures = [];
  const registry = readJson('ofsl/registry/modules.json');
  const idl = readJson('ofsl/idl/config/config.json');
  const context = buildEmitContext({
    coreBinding: registry.modules.config.coreBinding,
    deliveryProfile: 'module',
    idl,
    requestedModuleName: 'config',
    sdkSurface: registry.modules.config.sdkSurface,
    sdkTargetIds: ['cpp_sdk', 'ts'],
  }, failures);
  const source = renderTemplate('generator/templates/ts_sdk/dto.ejs', context, failures);

  assert.deepEqual(failures, []);
  assert.match(source, /import type \{ JsonValue \} from '@openfsn\/ofsl-runtime';/u);
  assert.match(source, /value: JsonValue;/u);
});

test('空 TypeScript DTO sidecar 保留模块身份以生成其公开声明文件', () => {
  const failures = [];
  const registry = readJson('ofsl/registry/modules.json');
  const idl = readJson(registry.modules.crypto.idl);
  const context = buildEmitContext({
    coreBinding: registry.modules.crypto.coreBinding,
    deliveryProfile: 'module',
    idl,
    requestedModuleName: 'crypto',
    sdkSurface: registry.modules.crypto.sdkSurface,
    sdkTargetIds: registry.modules.crypto.sdkTargets,
  }, failures);
  const source = renderTemplate('generator/templates/ts_sdk/dto.ejs', context, failures);

  assert.deepEqual(failures, []);
  assert.deepEqual([
    context.enumTypeModelList.length,
    context.resultModelList.length,
    context.namedTypeModelList.length,
  ], [0, 0, 0]);
  assert.match(source, /export \{\};/u);
});
