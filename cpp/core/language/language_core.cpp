// @aiep ofsl-rfc-0024-language-v2-unified-translation-deferred-callback#feature/language-contract
#include "language_core.h"
#include "language_core_detail.h"

#include <algorithm>
#include <cmath>
#include <limits>

namespace ofsl::language {

bool LanguageCore::configure(const JsonValue& config, ErrorCode& error) {
  if (!validateConfigValue(config, error) ||
      !rejectUnknownMembers(config, {"catalogs", "process", "scheduling", "limits"},
                            ErrorCode::invalid_options, error)) return false;
  if (findMember(config, "process") != nullptr) {
    return fail(ErrorCode::invalid_options, error);
  }

  auto nextState = std::make_shared<ConfigState>();
  if (const auto* limits = findMember(config, "limits")) {
    if (!readLimits(*limits, nextState->limits, error)) return false;
  }
  if (const auto* scheduling = findMember(config, "scheduling")) {
    if (!readScheduling(*scheduling, nextState->scheduling.processConcurrency,
                        nextState->scheduling.queueCapacity, nextState->scheduling.timeoutMs, error)) return false;
  }
  if (const auto* catalogs = findMember(config, "catalogs")) {
    if (!readCatalogs(*catalogs, nextState->catalogs, nextState->limits, error)) return false;
  }

  std::lock_guard lock(configMutex_);
  if (configState_->generation == std::numeric_limits<std::uint64_t>::max()) {
    return fail(ErrorCode::limit_exceeded, error);
  }
  nextState->generation = configState_->generation + 1;
  configState_ = std::move(nextState);
  return true;
}

bool LanguageCore::trans(const JsonValue& value, const JsonValue* options, JsonValue& output,
                         ErrorCode& error) const {
  std::shared_ptr<const ConfigState> snapshot;
  {
    std::lock_guard lock(configMutex_);
    snapshot = configState_;
  }
  const auto& limits = snapshot->limits;
  ByteStorage inputBytes;
  if (!encodeBounded(value, limits.inputBytes, limits.maxLeafBytes,
                     limits.maxDepth, limits.maxNodes, inputBytes, error)) return false;
  Options parsedOptions;
  ByteStorage optionsBytes;
  if (options != nullptr && options->kind != JsonValue::Kind::null_value) {
    if (!readOptions(options, parsedOptions, error) ||
        !encodeBounded(*options, limits.inputBytes, limits.maxLeafBytes,
                       limits.maxDepth, limits.maxNodes, optionsBytes, error)) return false;
    if (inputBytes.size() > limits.inputBytes - std::min<std::uint64_t>(limits.inputBytes, optionsBytes.size())) {
      return fail(ErrorCode::limit_exceeded, error);
    }
  }
  Path path;
  JsonOutputBudget outputBudget(limits);
  JsonValue result;
  if (!translateTree(value, path, parsedOptions, snapshot->catalogs, outputBudget, limits, result, error)) {
    return false;
  }
  ByteStorage encodedResult;
  if (!encodeBounded(result, limits.maxBatchResponseBytes, limits.maxLeafBytes,
                     limits.maxDepth, limits.maxNodes, encodedResult, error)) return false;
  output = std::move(result);
  return true;
}

bool LanguageCore::complete(const ValueStorage<std::uint8_t>& response,
                            const ValueStorage<std::uint8_t>& continuation,
                            ErrorCode& error) const {
  (void)response;
  (void)continuation;
  // WHY：未配置 process 的实现子集不会签发 pending continuation，任何 complete 都是协议错误。
  return fail(ErrorCode::callback_protocol_error, error);
}

std::uint64_t LanguageCore::configGeneration() const {
  std::lock_guard lock(configMutex_);
  return configState_->generation;
}

} // namespace ofsl::language
