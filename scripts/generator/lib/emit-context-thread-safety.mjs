// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/resource-lifecycle-linearization
// thread_safe C ABI 在唯一 resource envelope 上登记 owner operation 与 resource waiter。

export function buildThreadSafePlatformCapabilityGuard({ fn, context }) {
  if (fn?.attributes?.thread_safe !== true
      || !['atomic', 'synchronization'].includes(context?.moduleName)) return '';
  return `#if defined(__EMSCRIPTEN__)
  return OFSN_ERR_NOT_SUPPORTED;
#endif`;
}

export function buildThreadSafeResourceOperationGuard({ fn, cAbi, context }) {
  if (fn?.attributes?.thread_safe !== true) return '';
  const platformCapabilityGuard = buildThreadSafePlatformCapabilityGuard({ fn, context });
  const resourceParams = cAbi.params.filter((param) => param.marshalKind === 'resource');
  const resourceValidation = resourceParams.map((param) => `    if (${param.cName} == nullptr
        || ${param.cName}->owner != ctx
        || ${param.cName}->destroyed
        || ${param.cName}->payload == nullptr
        || ${param.cName}->envelope == nullptr
        || ${param.cName}->envelope->owner != ctx
        || ${param.cName}->envelope->state != resource_envelope_state::active
        || ${param.cName}->envelope->payload != ${param.cName}->payload) return OFSN_ERR_NOT_INITIALIZED;`).join('\n');
  const resourceAcquire = resourceParams.map((param) => `    if (std::find(ofsl_operation_guard.envelopes.begin(), ofsl_operation_guard.envelopes.end(), ${param.cName}->envelope) == ofsl_operation_guard.envelopes.end()) {
      ofsl_operation_guard.envelopes.push_back(${param.cName}->envelope);
      ++${param.cName}->envelope->active_operations;
      ++${param.cName}->envelope->waiter_count;
    }`).join('\n');
  return `${platformCapabilityGuard ? `${platformCapabilityGuard}\n` : ''}resource_operation_guard ofsl_operation_guard;
  {
    std::lock_guard<std::mutex> ofsl_operation_lock(ctx->resource_registry_mutex);
    if (ctx->destroying) return OFSN_ERR_NOT_INITIALIZED;
${resourceValidation ? `${resourceValidation}\n` : ''}    ++ctx->active_operations;
    ofsl_operation_guard.mutex = &ctx->resource_registry_mutex;
    ofsl_operation_guard.condition = &ctx->resource_registry_condition;
    ofsl_operation_guard.owner_active_operations = &ctx->active_operations;
${resourceAcquire}
  }`;
}
