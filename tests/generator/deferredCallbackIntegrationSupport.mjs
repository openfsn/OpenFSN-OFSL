// Deferred callback 集成测试辅助：提供 Core anchor 桩、json_value fixture 上下文与命名转换。
import assert from 'node:assert/strict';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';

export function buildDeferredCoreAnchorStub(model) {
  const segments = String(model?.generatedCoreAnchor ?? '').split('::');
  assert.equal(segments[0], 'ofsl', 'fixture anchor 必须属于 ofsl 命名空间');
  const functionName = segments.pop();
  const namespaceName = segments.join('::');
  assert.ok(namespaceName.length > 0 && functionName, 'fixture 缺少 generatedCoreAnchor');
  return `namespace ${namespaceName} {
inline ofsn_status_t ${functionName}(ofsl::runtime::DeferredCoreInvocation* invocation) noexcept {
  if (invocation == nullptr) return OFSN_ERR_NULL_PTR;
  if (invocation->phase == ofsl::runtime::DeferredCorePhase::start) {
    if (invocation->inputs.empty()) return OFSN_ERR_INVALID_ARG;
    invocation->request = invocation->inputs.front().value;
    invocation->continuation = {'c'};
    invocation->pending = true;
    return OFSN_OK;
  }
  if (invocation->phase == ofsl::runtime::DeferredCorePhase::complete) {
    invocation->result = invocation->response;
    return invocation->responseStatus;
  }
  invocation->result = invocation->inputs.empty() ? std::vector<std::uint8_t>{} : invocation->inputs.front().value;
  return OFSN_OK;
}
}
[[maybe_unused]] static ofsn_status_t deferredFixtureRequestTake(${model.handleType}* operation, ofsn_callback_scope_t* scope) {
  std::uint64_t ignored_request_length = 0;
  return ${model.requestTakeSymbol}(operation, nullptr, 0, &ignored_request_length,
      &scope->owner_token, &scope->generation, &scope->request_token, &scope->causal_token);
}
[[maybe_unused]] static ofsn_status_t deferredFixtureComplete(
    ${model.handleType}* operation,
    const ofsn_callback_scope_t& scope,
    const std::uint8_t* output,
    std::uint64_t output_length,
    ofsn_status_t completion_status) {
  return ${model.completeSymbol}(operation, scope.owner_token, scope.generation,
      scope.request_token, scope.causal_token, output, output_length, completion_status);
}`;
}

export function buildJsonDeferredFixtureContext() {
  const idl = jsonValueFixtureIdl();
  idl.services.Probe.functions.echo.attributes = { async: true, deferred: true, requires: [], thread_safe: true };
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'json_value_probe',
    sdkSurface: 'JsonValueProbe',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  return { context, failures };
}

export function jsonValueFixtureIdl() {
  return {
    idlVersion: '2.0.0',
    module: 'json_value_probe',
    namespace: 'ofsl.json_value_probe',
    types: {},
    errors: { values: [] },
    services: {
      Probe: {
        functions: {
          echo: {
            params: [{ name: 'payload', type: { type: 'json_value' } }],
            returns: { type: 'json_value' },
            errors: [],
            action: 'move',
            exposure: 'portable_api',
            publicOwner: 'json_value_probe.Probe',
            publicSubject: 'json_value_probe',
            publicVerb: 'get',
            publicMethod: 'echo',
            cSymbol: 'ofsn_json_value_probe_get',
            attributes: { async: false, requires: [], thread_safe: true },
            generatedCoreAnchor: 'ofsl::json_value_probe::echo',
          },
        },
      },
    },
    encoding: { composite: 'utf8_json' },
  };
}

export function toSnakeCase(value) {
  return String(value).replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);
}
