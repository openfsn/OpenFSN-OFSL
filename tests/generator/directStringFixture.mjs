import assert from 'node:assert/strict';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

export const directStringCases = [
  ['void', { type: 'void' }],
  ['scalar', { type: 'int32' }],
  ['optionalScalar', optional({ type: 'int32' })],
  ['string', { type: 'string' }],
  ['optionalString', optional({ type: 'string' })],
  ['bytes', { type: 'bytes' }],
  ['optionalBytes', optional({ type: 'bytes' })],
  ['json', { type: 'Profile' }],
  ['optionalJson', optional({ type: 'Profile' })],
];

export function createDirectStringMatrix(options = {}) {
  const selectedCases = options.cases ?? directStringCases;
  const includeAuthorized = options.includeAuthorized ?? true;
  const functionModels = selectedCases.flatMap(([caseName, returns]) => [
    fixtureFunction(caseName, returns, false),
    ...(includeAuthorized ? [fixtureFunction(`${caseName}Authorized`, returns, true)] : []),
  ]);
  const functions = Object.fromEntries(functionModels.map(({ name, ...fn }) => [name, fn]));
  const failures = [];
  const context = buildEmitContext({
    idl: {
      idlVersion: '2.0.0',
      module: 'direct_string_matrix',
      namespace: 'ofsl.direct_string_matrix',
      types: {
        Profile: {
          kind: 'struct',
          action: 'move',
          exposure: 'value_type',
          publicOwner: 'direct_string_matrix.Profile',
          fields: [{ name: 'displayName', type: { type: 'string' } }],
        },
      },
      errors: { values: [] },
      services: {
        DirectStringMatrix: {
          lifecycle: { create: true, destroy: true },
          functions,
        },
      },
    },
    requestedModuleName: 'direct_string_matrix',
    sdkSurface: 'DirectStringMatrix',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  assert.ok(context, 'direct-string matrix fixture 必须成功建立上下文');
  assert.deepEqual(failures, [], 'direct-string matrix fixture 本身不得产生 Generator 错误');
  return context;
}

export function getMatrixFunction(context, caseName, authorized = false) {
  const name = authorized ? `${caseName}Authorized` : caseName;
  const fn = context.functions.find((candidate) => candidate.name === name);
  assert.ok(fn, `fixture 必须包含 ${name}`);
  return fn;
}

export function renderMatrixTemplate(context, path) {
  const failures = [];
  const output = renderTemplate(path, context, failures);
  assert.deepEqual(failures, [], `${path} 必须可渲染`);
  return output;
}

export function collectChecks(checks) {
  const failures = [];
  for (const [label, check] of checks) {
    try {
      check();
    } catch (error) {
      failures.push(`${label}: ${error.message}`);
    }
  }
  return failures;
}

function optional(item) {
  return { type: 'optional', item };
}

function fixtureFunction(name, returns, authorized) {
  const publicSubject = `direct_string_${name.replace(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`)}`;
  return {
    name,
    params: [{ name: 'text', type: { type: 'string' } }],
    returns,
    errors: [],
    action: 'move',
    exposure: 'portable_api',
    publicOwner: 'direct_string_matrix.DirectStringMatrix',
    publicSubject,
    publicVerb: 'read',
    publicMethod: name,
    cSymbol: `ofsn_${publicSubject}_read`,
    generatedCoreAnchor: `ofsl::direct_string_matrix::${name}`,
    attributes: {
      async: false,
      requires: authorized ? ['direct-string.use'] : [],
    },
  };
}
