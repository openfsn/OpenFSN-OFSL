// @aiep ofsl-rfc-0024-language-v2-unified-translation-deferred-callback#feature/language-contract
#ifndef OFSL_LANGUAGE_CORE_H
#define OFSL_LANGUAGE_CORE_H

#include "../ofstd/ofstd_canonical_json.h"
#include "../ofstd/ofstd_storage.h"

#include <cstdint>
#include <memory>
#include <mutex>
#include <utility>

namespace ofsl::language {

using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

enum class ErrorCode { invalid_data, invalid_options, key_not_found, limit_exceeded, callback_protocol_error };

using JsonValue = ::ofsl::ofstd::CanonicalJsonValue;

class LanguageCore final {
public:
  bool configure(const JsonValue& config, ErrorCode& error);
  bool trans(const JsonValue& value, const JsonValue* options, JsonValue& output, ErrorCode& error) const;
  bool complete(const ValueStorage<std::uint8_t>& response,
                const ValueStorage<std::uint8_t>& continuation, ErrorCode& error) const;
  std::uint64_t configGeneration() const;

private:
  struct Limits final {
    std::uint64_t inputBytes = 1'048'576;
    std::uint32_t maxDepth = 64;
    std::uint64_t maxNodes = 100'000;
    std::uint64_t maxLeafBytes = 65'536;
    std::uint32_t maxBatchItems = 64;
    std::uint64_t maxBatchRequestBytes = 262'144;
    std::uint64_t maxBatchResponseBytes = 262'144;
  };

  struct Scheduling final {
    std::uint32_t processConcurrency = 4;
    std::uint32_t queueCapacity = 1'024;
    std::uint32_t timeoutMs = 30'000;
  };

  // WHY：排序目录项沿用 OFSTD 存储别名，避免私有状态依赖另一套容器语义。
  using Entries = ValueStorage<std::pair<std::pair<TextStorage, TextStorage>, TextStorage>>;
  using Catalogs = ValueStorage<std::pair<std::pair<TextStorage, TextStorage>, Entries>>;

  struct ConfigState final {
    Catalogs catalogs;
    Limits limits;
    Scheduling scheduling;
    std::uint64_t generation = 0;
  };

  mutable std::mutex configMutex_;
  std::shared_ptr<const ConfigState> configState_ = std::make_shared<const ConfigState>();
};

} // namespace ofsl::language

#endif
