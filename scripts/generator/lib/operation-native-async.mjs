// Native 通用 @ofsl.async 操作的非阻塞 libuv 异步派发投影（零自研线程池，复用 ofsl_libuv uv_queue_work）。
export const NATIVE_ASYNC_GUARD = '!defined(__EMSCRIPTEN__) && defined(OFSL_ASYNC_OPERATION_USE_LIBUV) && OFSL_ASYNC_OPERATION_USE_LIBUV';

const declarationName = (declaration) => /([A-Za-z_][A-Za-z0-9_]*)\s*$/u.exec(String(declaration))?.[1];

function appendBytesCapture(captures, ptrName, lenName, element) {
  captures.push({
    field: `  std::vector<${element}> ${ptrName}_copy;\n  bool ${ptrName}_was_null = false;\n  ${element} ${ptrName}_empty{};`,
    assign: `    if (${ptrName} == nullptr && ${lenName} != 0) { delete operation; return OFSN_ERR_NULL_PTR; }
    if (${lenName} > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())) { delete operation; return OFSN_ERR_RESOURCE_EXHAUSTED; }
    operation->${ptrName}_was_null = (${ptrName} == nullptr);
    if (${lenName} != 0) operation->${ptrName}_copy.assign(${ptrName}, ${ptrName} + static_cast<std::size_t>(${lenName}));`,
    local: `    const ${element}* ${ptrName} = operation->${ptrName}_was_null ? nullptr : (operation->${ptrName}_copy.empty() ? &operation->${ptrName}_empty : operation->${ptrName}_copy.data());
    const std::uint64_t ${lenName} = static_cast<std::uint64_t>(operation->${ptrName}_copy.size());`,
  });
}

export function buildNativeAsyncOperation({ model, cAbi, canonicalInputNames, entryTimeName, anchorCall, statePrefix }) {
  const captures = [];
  let hasResourceInput = false;

  for (const param of cAbi.params ?? []) {
    const name = param.cName;
    const decls = param.cDecls ?? [];
    if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) return null;

    if (param.abiKind === 'resource') {
      if (decls.length !== 1 || declarationName(decls[0]) !== name) return null;
      const field = decls[0].replace(new RegExp(`${name}\\s*$`, 'u'), `${name}_held`);
      captures.push({
        field: `  ${field} = nullptr;`,
        assign: `    operation->${name}_held = ${name};`,
        local: `    auto ${name} = operation->${name}_held;`,
      });
      hasResourceInput = true;
    } else if (param.cppCanonicalValidationDescriptor) {
      const typed = canonicalInputNames.get(param);
      if (!typed) return null;
      captures.push({
        field: `  ofsl::ofstd::CanonicalJsonValue ${typed}_held;\n  std::uint64_t ${name}_length = 0;`,
        assign: `    operation->${typed}_held = std::move(${typed});\n    operation->${name}_length = ${name}_len;`,
        local: `    auto& ${typed} = operation->${typed}_held;\n    const auto ${name}_len = operation->${name}_length;`,
      });
    } else if (param.abiKind === 'union') {
      if (decls.length !== 4) return null;
      const infoPtr = declarationName(decls[0]);
      const infoLen = declarationName(decls[1]);
      const payloadPtr = declarationName(decls[2]);
      const payloadLen = declarationName(decls[3]);
      if (!infoPtr || !infoLen || !payloadPtr || !payloadLen) return null;
      appendBytesCapture(captures, infoPtr, infoLen, 'std::uint8_t');
      appendBytesCapture(captures, payloadPtr, payloadLen, 'std::uint8_t');
    } else if (param.marshalKind === 'string' || param.marshalKind === 'buffer' || param.abiKind === 'utf8_json') {
      if (decls.length !== 2 || declarationName(decls[0]) !== name || declarationName(decls[1]) !== `${name}_len`) return null;
      const element = param.marshalKind === 'string' ? 'char' : 'std::uint8_t';
      appendBytesCapture(captures, name, `${name}_len`, element);
    } else if (decls.length === 1 && declarationName(decls[0]) === name && !decls[0].includes('*')) {
      captures.push({
        field: `  ${decls[0].replace(new RegExp(`${name}\\s*$`, 'u'), `${name}_held`)}{};`,
        assign: `    operation->${name}_held = ${name};`,
        local: `    const auto ${name} = operation->${name}_held;`,
      });
    } else {
      return null;
    }
  }

  const callbackName = `${model.startSymbol}_native_async_run`;
  const includes = `#if ${NATIVE_ASYNC_GUARD}
#include "ofsn_async_executor.hpp"
${cAbi.requiresAuth ? '#include "ofsn_context_internal.hpp"\n' : ''}#include <condition_variable>
#include <memory>
#include <mutex>
#endif`;

  const fields = `#if ${NATIVE_ASYNC_GUARD}
  std::mutex mutex;
  std::condition_variable cv;
  bool in_flight = false;
  bool cancel_requested = false;
  bool detached = false;
${cAbi.requiresAuth ? '  const ofsn_context_t* context_held = nullptr;\n  std::unique_ptr<ofsl::runtime::ContextLease> context_lease;\n' : ''}${entryTimeName ? `  std::chrono::steady_clock::time_point ${entryTimeName}_held{};\n` : ''}${captures.map((item) => item.field).join('\n')}
#endif`;

  const prepare = `${cAbi.requiresAuth ? `    operation->context_lease = std::make_unique<ofsl::runtime::ContextLease>(context);
    if (!*operation->context_lease) { delete operation; return OFSN_ERR_PERMISSION_DENIED; }
    operation->context_held = context;
` : ''}${entryTimeName ? `    operation->${entryTimeName}_held = ${entryTimeName};
` : ''}${captures.map((item) => item.assign).join('\n')}`;

  const requiresSyncDestroy = hasResourceInput || model.resultKind === 'resource';

  const callback = `#if ${NATIVE_ASYNC_GUARD}
static void ${callbackName}(void* value) noexcept {
  auto* operation = static_cast<${model.handleType}*>(value);
  {
${cAbi.requiresAuth ? '    std::unique_ptr<ofsl::runtime::ContextLease> early_lease;\n' : ''}    bool skip_work = false;
    {
      std::lock_guard<std::mutex> lock(operation->mutex);
      if (operation->cancel_requested || operation->detached || operation->state != ${statePrefix}_PENDING) {
        skip_work = true;
${cAbi.requiresAuth ? '        early_lease = std::move(operation->context_lease);\n        operation->context_held = nullptr;\n' : ''}      }
    }
    if (skip_work) {
${cAbi.requiresAuth ? '      early_lease.reset();\n' : ''}      bool should_delete = false;
      {
        std::lock_guard<std::mutex> finish_lock(operation->mutex);
        should_delete = operation->detached;
        operation->in_flight = false;
        if (!should_delete) operation->cv.notify_all();
      }
      if (should_delete) delete operation;
      return;
    }
  }
  ofsn_status_t operation_status = OFSN_ERR_INTERNAL;
  try {
${cAbi.requiresAuth ? '    const auto* context = operation->context_held;\n' : ''}${entryTimeName ? `    const auto ${entryTimeName} = operation->${entryTimeName}_held;\n` : ''}${captures.map((item) => item.local).join('\n')}
${anchorCall}
  } catch (const std::bad_alloc&) {
    operation_status = OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    operation_status = OFSN_ERR_INTERNAL;
  }
${cAbi.requiresAuth ? `  {
    std::unique_ptr<ofsl::runtime::ContextLease> release_lease;
    {
      std::lock_guard<std::mutex> lock(operation->mutex);
      release_lease = std::move(operation->context_lease);
      operation->context_held = nullptr;
    }
    release_lease.reset();
  }
` : ''}  bool should_delete = false;
  {
    std::lock_guard<std::mutex> finish_lock(operation->mutex);
    if (operation->detached) {
      should_delete = true;
    } else if (operation->state == ${statePrefix}_PENDING) {
      operation->status = operation_status;
      operation->state = operation_status == OFSN_OK ? ${statePrefix}_READY : ${statePrefix}_FAILED;
    }
    operation->in_flight = false;
    if (!should_delete) operation->cv.notify_all();
  }
  if (should_delete) delete operation;
}
#endif`;

  return {
    guard: NATIVE_ASYNC_GUARD,
    includes,
    fields,
    prepare,
    callback,
    callbackName,
    hasResourceInput,
    requiresSyncDestroy,
  };
}
