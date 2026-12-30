// @aiep ofsl-config-plan-0001-module-implementation#feature/config-core
#include "config_core.h"

// Config 每源只调用 Collections 的迭代式 RFC 8259 parser 一次，并保存拥有值快照。
#include "ofsn_config.h"

#include "../json/collections_json.hpp"
#include "../ofstd/ofstd_canonical_json.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <algorithm>
#include <cstddef>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::config {
namespace detail {

inline constexpr std::uint64_t kMaxRequestBytes = 8ULL * 1024ULL * 1024ULL;
inline constexpr std::uint64_t kMaxSourceBytes = 1ULL * 1024ULL * 1024ULL;
inline constexpr std::uint64_t kMaxAggregateBytes = 4ULL * 1024ULL * 1024ULL;
inline constexpr std::uint64_t kMaxTotalNodes = 65'536ULL;
inline constexpr std::uint64_t kMaxLookupOutputNodes = kMaxTotalNodes + 3ULL;
inline constexpr std::uint64_t kMaxOutputBytes = 8ULL * 1024ULL * 1024ULL;
inline constexpr std::uint64_t kMaxStoredRootBytes = kMaxOutputBytes - 1'024ULL;
inline constexpr std::uint32_t kMaxDepth = 64U;
inline constexpr std::uint32_t kMaxLookupOutputDepth = kMaxDepth + 1U;
inline constexpr std::uint64_t kMaxStringBytes = 1ULL * 1024ULL * 1024ULL;
inline constexpr std::uint64_t kMaxPathBytes = 4'096ULL;
inline constexpr std::size_t kMaxSources = 32U;

struct Source final {
  std::string name;
  ofsl::ofstd::CanonicalJsonValue root;
};

}  // namespace detail
}  // namespace ofsl::config
#include "config_layered_internal.hpp"
struct ofsn_config final {
  std::mutex mutex;
  std::vector<ofsl::config::detail::Source> sources;
  std::shared_ptr<const ofsl::config::detail::LayeredSnapshot> layered; };

namespace ofsl::config {
namespace detail {

class ConfigHandleRegistry final {
public:
  using Table = ofsl::runtime::l0::GenerationalHandleTable<std::shared_ptr<ofsn_config_t>, 16U>;

  ConfigHandleRegistry() noexcept
      : table_(static_cast<std::size_t>(OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_HARD_MAX),
               Table::maxPlatformPointerGeneration()) {}

  ofsn_status_t insert(std::shared_ptr<ofsn_config_t> impl,
                       ofsn_config_t** outHandle) noexcept {
    if (impl == nullptr || outHandle == nullptr) return OFSN_ERR_NULL_PTR;
    std::lock_guard<std::mutex> lock(mutex_);
    const std::uint64_t handleId = table_.allocate(std::move(impl));
    if (handleId == 0U) return OFSN_ERR_RESOURCE_EXHAUSTED;
    *outHandle = reinterpret_cast<ofsn_config_t*>(static_cast<std::uintptr_t>(handleId));
    return OFSN_OK;
  }

  std::shared_ptr<ofsn_config_t> retain(const ofsn_config_t* handle) noexcept {
    if (handle == nullptr) return {};
    const auto handleId = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
    std::lock_guard<std::mutex> lock(mutex_);
    auto* const slot = table_.borrow(handleId);
    if (slot == nullptr) return {};
    return *slot;
  }

  ofsn_status_t erase(ofsn_config_t* handle) noexcept {
    if (handle == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    const auto handleId = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
    std::shared_ptr<ofsn_config_t> removed;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (!table_.release(handleId, &removed)) {
        return OFSN_ERR_NOT_INITIALIZED;
      }
    }
    // 在注册表锁外销毁配置快照对象。
    removed.reset();
    return OFSN_OK;
  }

private:
  std::mutex mutex_;
  Table table_;
};

ConfigHandleRegistry& configRegistry() noexcept {
  static ConfigHandleRegistry instance;
  return instance;
}

using JsonValue = ofsl::ofstd::CanonicalJsonValue;

const JsonValue* member(const JsonValue& object, std::string_view key) noexcept {
  if (object.kind != JsonValue::Kind::object) return nullptr;
  const auto lessUtf8 = [](std::string_view left, std::string_view right) noexcept {
    return std::lexicographical_compare(
        left.begin(), left.end(), right.begin(), right.end(),
        [](char lhs, char rhs) noexcept {
          return static_cast<unsigned char>(lhs) < static_cast<unsigned char>(rhs);
        });
  };
  const auto found = std::lower_bound(object.members.begin(), object.members.end(), key,
      [&lessUtf8](const auto& item, std::string_view name) noexcept {
        return lessUtf8(item.first, name);
      });
  return found != object.members.end() && found->first == key ? &found->second : nullptr;
}

bool validDotPath(std::string_view path) noexcept {
  if (path.empty()) return true;
  std::size_t start = 0;
  while (start < path.size()) {
    const auto separator = path.find('.', start);
    const auto end = separator == std::string_view::npos ? path.size() : separator;
    if (end == start) return false;
    start = end + 1;
  }
  return path.back() != '.';
}

bool validPointer(std::string_view pointer) noexcept {
  if (pointer.empty()) return true;
  if (pointer.front() != '/') return false;
  for (std::size_t index = 0; index < pointer.size(); ++index) {
    if (pointer[index] != '~') continue;
    if (index + 1 >= pointer.size()
        || (pointer[index + 1] != '0' && pointer[index + 1] != '1')) return false;
    ++index;
  }
  return true;
}

enum class SegmentStatus : std::uint8_t { found, missing, invalid };

SegmentStatus arrayIndex(std::string_view token, std::size_t element_count,
                         std::size_t* out_index) noexcept {
  if (token.empty() || (token.size() > 1U && token.front() == '0')) return SegmentStatus::invalid;
  std::uint64_t value = 0;
  bool overflow = false;
  for (const char character : token) {
    if (character < '0' || character > '9') return SegmentStatus::invalid;
    const auto digit = static_cast<std::uint64_t>(character - '0');
    if (value > (std::numeric_limits<std::uint64_t>::max() - digit) / 10ULL) {
      overflow = true;
    } else if (!overflow) {
      value = value * 10ULL + digit;
    }
  }
  if (overflow || value >= element_count) return SegmentStatus::missing;
  *out_index = static_cast<std::size_t>(value);
  return SegmentStatus::found;
}

SegmentStatus descend(const JsonValue& current, std::string_view token,
                      const JsonValue** out_value) noexcept {
  if (current.kind == JsonValue::Kind::object) {
    const auto* value = member(current, token);
    if (value == nullptr) return SegmentStatus::missing;
    *out_value = value;
    return SegmentStatus::found;
  }
  if (current.kind == JsonValue::Kind::array) {
    std::size_t index = 0;
    const auto status = arrayIndex(token, current.elements.size(), &index);
    if (status != SegmentStatus::found) return status;
    *out_value = &current.elements[index];
    return SegmentStatus::found;
  }
  return SegmentStatus::missing;
}

struct ResolvedPath final {
  ofsn_status_t status = OFSN_OK;
  const JsonValue* value = nullptr;
};

ResolvedPath resolveDot(const JsonValue& root, std::string_view path) noexcept {
  if (path.empty()) return {OFSN_OK, &root};
  if (!validDotPath(path)) return {OFSN_ERR_INVALID_ARG, nullptr};

  const JsonValue* current = &root;
  std::size_t start = 0;
  while (start < path.size()) {
    const auto separator = path.find('.', start);
    const auto end = separator == std::string_view::npos ? path.size() : separator;
    const auto status = descend(*current, path.substr(start, end - start), &current);
    if (status == SegmentStatus::invalid) return {OFSN_ERR_INVALID_ARG, nullptr};
    if (status == SegmentStatus::missing) return {OFSN_OK, nullptr};
    start = end + 1;
  }
  return {OFSN_OK, current};
}

ResolvedPath resolvePointer(const JsonValue& root, std::string_view pointer) {
  if (pointer.empty()) return {OFSN_OK, &root};
  if (!validPointer(pointer)) return {OFSN_ERR_INVALID_ARG, nullptr};

  const JsonValue* current = &root;
  std::size_t start = 1U;
  while (start <= pointer.size()) {
    const auto separator = pointer.find('/', start);
    const auto end = separator == std::string_view::npos ? pointer.size() : separator;
    const auto encoded = pointer.substr(start, end - start);
    std::string token;
    token.reserve(encoded.size());
    for (std::size_t index = 0; index < encoded.size(); ++index) {
      if (encoded[index] != '~') {
        token.push_back(encoded[index]);
      } else {
        ++index;
        token.push_back(encoded[index] == '0' ? '~' : '/');
      }
    }
    const auto status = descend(*current, token, &current);
    if (status == SegmentStatus::invalid) return {OFSN_ERR_INVALID_ARG, nullptr};
    if (status == SegmentStatus::missing) return {OFSN_OK, nullptr};
    if (separator == std::string_view::npos) break;
    start = end + 1U;
  }
  return {OFSN_OK, current};
}

ResolvedPath findInSources(const ofsn_config_t& config, std::string_view path,
                           bool pointer) {
  if (pointer ? !validPointer(path) : !validDotPath(path)) return {OFSN_ERR_INVALID_ARG, nullptr};
  if (config.layered != nullptr && config.layered->active) {
    return pointer ? resolvePointer(config.layered->mergedRoot, path) : resolveDot(config.layered->mergedRoot, path);
  }
  for (const auto& source : config.sources) {
    const auto resolved = pointer ? resolvePointer(source.root, path) : resolveDot(source.root, path);
    if (resolved.status != OFSN_OK) return resolved;
    if (resolved.value != nullptr) return resolved;
  }
  return {OFSN_OK, nullptr};}

ofsn_status_t validateOutput(std::uint8_t* out_buffer, std::uint64_t out_capacity,
                             std::uint64_t* out_length) noexcept {
  if (out_length == nullptr || (out_buffer == nullptr && out_capacity != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  return OFSN_OK;
}

ofsn_status_t validatePath(const ofsn_config_t* config, const char* path,
                           std::uint64_t path_length,
                           std::string_view* out_path,
                           std::shared_ptr<ofsn_config_t>* out_resolved) noexcept {
  *out_resolved = configRegistry().retain(config);
  if (*out_resolved == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (path == nullptr && path_length != 0U) return OFSN_ERR_NULL_PTR;
  if (path_length > kMaxPathBytes
      || path_length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_INVALID_ARG;
  }
  *out_path = std::string_view(path == nullptr ? "" : path,
                               static_cast<std::size_t>(path_length));
  return OFSN_OK;
}

ofsn_status_t statusFromCurrentException() noexcept {
  try {
    throw;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t encodeJsonValue(const JsonValue& value, std::uint8_t* out_buffer,
                              std::uint64_t out_capacity,
                              std::uint64_t* out_length) {
  const ofsl::ofstd::JsonBudget budget{
      kMaxOutputBytes, kMaxStringBytes, kMaxDepth, kMaxTotalNodes};
  const auto encoded = ofsl::ofstd::encodeCanonicalJsonValue(
      value, ofsl::ofstd::kCanonicalJsonValueDescriptor, budget);
  *out_length = static_cast<std::uint64_t>(encoded.size());
  if (out_buffer == nullptr) return OFSN_OK;
  if (out_capacity < encoded.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!encoded.empty()) std::memcpy(out_buffer, encoded.data(), encoded.size());
  return OFSN_OK;
}

ofsn_status_t encodeLookup(const ConfigLookup& result, std::uint8_t* out_buffer,
                           std::uint64_t out_capacity,
                           std::uint64_t* out_length) noexcept;

ofsn_status_t strictLookup(const ofsn_config_t* config, const char* path,
                           std::uint64_t path_length, std::string_view* out_path,
                           std::shared_ptr<ofsn_config_t>* out_resolved,
                           std::unique_lock<std::mutex>* out_lock,
                           const JsonValue** out_value) noexcept {
  const auto path_status = validatePath(config, path, path_length, out_path, out_resolved);
  if (path_status != OFSN_OK) return path_status;
  *out_lock = std::unique_lock<std::mutex>((*out_resolved)->mutex);
  const auto result = findInSources(**out_resolved, *out_path, false);
  if (result.status != OFSN_OK) return result.status;
  if (result.value == nullptr) return OFSN_CONFIG_ERR_KEY_NOT_FOUND;
  *out_value = result.value;
  return OFSN_OK;
}

}  // namespace detail

ofsn_status_t generatedCanonicalEncodeConfigLookup(
    const ConfigLookup&, std::uint8_t*, std::uint64_t, std::uint64_t*,
    const ofsl::ofstd::JsonBudget&) noexcept;

}  // namespace ofsl::config

namespace ofsl::config {
namespace detail {

ofsn_status_t encodeLookup(const ConfigLookup& result, std::uint8_t* out_buffer,
                           std::uint64_t out_capacity,
                           std::uint64_t* out_length) noexcept {
  const ofsl::ofstd::JsonBudget budget{
      kMaxOutputBytes, kMaxStringBytes, kMaxLookupOutputDepth, kMaxLookupOutputNodes};
  return generatedCanonicalEncodeConfigLookup(
      result, out_buffer, out_capacity, out_length, budget);
}

ResolvedPath locate(const ofsn_config_t& config, std::string_view path,
                    bool pointer, const std::string** out_source) {
  if (pointer ? !validPointer(path) : !validDotPath(path)) return {OFSN_ERR_INVALID_ARG, nullptr};
  if (config.layered != nullptr && config.layered->active) {
    const auto resolved = pointer ? resolvePointer(config.layered->mergedRoot, path) : resolveDot(config.layered->mergedRoot, path);
    *out_source = (resolved.status == OFSN_OK && resolved.value != nullptr) ? detail::findLayeredSourcePtr(*config.layered, path.data(), path.size(), pointer) : nullptr;
    return resolved;
  }
  for (const auto& source : config.sources) {
    const auto resolved = pointer ? resolvePointer(source.root, path) : resolveDot(source.root, path);
    if (resolved.status != OFSN_OK) return resolved;
    if (resolved.value != nullptr) { *out_source = &source.name; return resolved; }
  }
  *out_source = nullptr;
  return {OFSN_OK, nullptr};
}

ofsn_status_t findCommon(ofsn_config_t* config, const char* path,
                         std::uint64_t path_length, bool pointer,
                         std::uint8_t* out_buffer, std::uint64_t out_capacity,
                         std::uint64_t* out_length) noexcept {
  if (const auto status = validateOutput(out_buffer, out_capacity, out_length);
      status != OFSN_OK) return status;
  const auto resolvedConfig = configRegistry().retain(config);
  if (resolvedConfig == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (path == nullptr && path_length != 0U) return OFSN_ERR_NULL_PTR;
  if (path_length > kMaxPathBytes
      || path_length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::string_view view(path == nullptr ? "" : path,
                              static_cast<std::size_t>(path_length));
  try {
    std::lock_guard<std::mutex> lock(resolvedConfig->mutex);
    const std::string* source = nullptr;
    const auto resolved = locate(*resolvedConfig, view, pointer, &source);
    if (resolved.status != OFSN_OK) return resolved.status;
    ConfigLookup result;
    if (resolved.value != nullptr) {
      result.found = true;
      result.value = *resolved.value;
      if (source != nullptr) { result.source = *source; }
    }
    return encodeLookup(result, out_buffer, out_capacity, out_length);
  } catch (...) {
    return statusFromCurrentException();
  }
}

ofsn_status_t getCommon(ofsn_config_t* config, const char* path,
                        std::uint64_t path_length, bool pointer,
                        std::uint8_t* out_buffer, std::uint64_t out_capacity,
                        std::uint64_t* out_length) noexcept {
  if (const auto status = validateOutput(out_buffer, out_capacity, out_length);
      status != OFSN_OK) return status;
  const auto resolvedConfig = configRegistry().retain(config);
  if (resolvedConfig == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (path == nullptr && path_length != 0U) return OFSN_ERR_NULL_PTR;
  if (path_length > kMaxPathBytes
      || path_length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::string_view view(path == nullptr ? "" : path,
                              static_cast<std::size_t>(path_length));
  try {
    std::lock_guard<std::mutex> lock(resolvedConfig->mutex);
    const auto resolved = findInSources(*resolvedConfig, view, pointer);
    if (resolved.status != OFSN_OK) return resolved.status;
    if (resolved.value == nullptr) return OFSN_CONFIG_ERR_KEY_NOT_FOUND;
    return encodeJsonValue(*resolved.value, out_buffer, out_capacity, out_length);
  } catch (...) {
    return statusFromCurrentException();
  }
}

}  // namespace detail

ofsn_status_t create(ofsn_config_t** out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
  std::shared_ptr<ofsn_config_t> config;
  try {
    config = std::make_shared<ofsn_config_t>();
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
  return detail::configRegistry().insert(std::move(config), out_handle);
}

ofsn_status_t replace(std::chrono::steady_clock::time_point entry_time,
                      ofsn_config_t* config,
                      const ofsl::ofstd::CanonicalJsonValue& request,
                      std::uint64_t request_length) noexcept {
  static_cast<void>(entry_time);
  const auto resolvedConfig = detail::configRegistry().retain(config);
  if (resolvedConfig == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (request_length > detail::kMaxRequestBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (request.kind != detail::JsonValue::Kind::object) return OFSN_ERR_INVALID_ARG;
  const auto* sources = detail::member(request, "sources");
  if (sources == nullptr || sources->kind != detail::JsonValue::Kind::array) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (sources->elements.size() > detail::kMaxSources) return OFSN_ERR_INVALID_ARG;

  try {
    std::vector<detail::Source> candidate;
    candidate.reserve(sources->elements.size());
    std::uint64_t aggregate_bytes = 0;
    std::uint64_t total_nodes = 0;

    for (const auto& source_input : sources->elements) {
      const auto* name_value = detail::member(source_input, "name");
      const auto* data_value = detail::member(source_input, "data");
      if (name_value == nullptr || name_value->kind != detail::JsonValue::Kind::string
          || data_value == nullptr || data_value->kind != detail::JsonValue::Kind::bytes) {
        return OFSN_ERR_INVALID_ARG;
      }
      const auto& name = name_value->stringValue;
      const auto& bytes = data_value->bytesValue;
      if (name.empty() || name.size() > 128U) return OFSN_ERR_INVALID_ARG;
      for (const auto& previous : candidate) {
        if (previous.name == name) return OFSN_ERR_INVALID_ARG;
      }

      const auto source_bytes = static_cast<std::uint64_t>(bytes.size());
      if (source_bytes > detail::kMaxSourceBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (source_bytes > detail::kMaxAggregateBytes - aggregate_bytes) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      aggregate_bytes += source_bytes;

      const auto remaining_nodes = detail::kMaxTotalNodes - total_nodes;
      auto parsed = ofsl::json::json_detail::parseRfc8259JsonView(
          bytes.empty() ? nullptr : bytes.data(), source_bytes,
          detail::kMaxDepth, remaining_nodes, detail::kMaxSourceBytes);
      if (parsed.error == ofsl::json::json_detail::JsonErrorKind::limit) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      if (parsed.error != ofsl::json::json_detail::JsonErrorKind::none) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (parsed.guard.value.kind != detail::JsonValue::Kind::object) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (parsed.nodes > remaining_nodes) return OFSN_ERR_RESOURCE_EXHAUSTED;
      total_nodes += parsed.nodes;

      const ofsl::ofstd::JsonBudget stored_root_budget{
          detail::kMaxOutputBytes, detail::kMaxStringBytes,
          detail::kMaxDepth, detail::kMaxTotalNodes};
      const auto canonical = ofsl::ofstd::encodeCanonicalJsonValue(
          parsed.guard.value, ofsl::ofstd::kCanonicalJsonValueDescriptor,
          stored_root_budget);
      if (canonical.size() > detail::kMaxStoredRootBytes) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      candidate.push_back({name, std::move(parsed.guard.value)});
    }

    {
      std::lock_guard<std::mutex> lock(resolvedConfig->mutex);
      resolvedConfig->sources.swap(candidate); resolvedConfig->layered.reset();
    }
    return OFSN_OK;
  } catch (...) {
    return detail::statusFromCurrentException();
  }
}

ofsn_status_t has(ofsn_config_t* config, const char* path,
                  std::uint64_t path_length, std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  std::string_view view;
  std::shared_ptr<ofsn_config_t> resolvedConfig;
  const auto path_status = detail::validatePath(config, path, path_length, &view, &resolvedConfig);
  if (path_status != OFSN_OK) return path_status;
  std::lock_guard<std::mutex> lock(resolvedConfig->mutex);
  const auto resolved = detail::findInSources(*resolvedConfig, view, false);
  if (resolved.status != OFSN_OK) return resolved.status;
  *out_value = resolved.value == nullptr ? 0 : 1;
  return OFSN_OK;
}

ofsn_status_t find(ofsn_config_t* config, const char* path,
                   std::uint64_t path_length, std::uint8_t* out_buffer,
                   std::uint64_t out_capacity, std::uint64_t* out_length) noexcept {
  return detail::findCommon(config, path, path_length, false,
                            out_buffer, out_capacity, out_length);
}

ofsn_status_t get(ofsn_config_t* config, const char* path,
                  std::uint64_t path_length, std::uint8_t* out_buffer,
                  std::uint64_t out_capacity, std::uint64_t* out_length) noexcept {
  return detail::getCommon(config, path, path_length, false,
                           out_buffer, out_capacity, out_length);
}

ofsn_status_t getString(ofsn_config_t* config, const char* path,
                        std::uint64_t path_length, std::uint8_t* out_buffer,
                        std::uint64_t out_capacity, std::uint64_t* out_length) noexcept {
  if (const auto status = detail::validateOutput(out_buffer, out_capacity, out_length);
      status != OFSN_OK) return status;
  std::string_view view;
  std::shared_ptr<ofsn_config_t> resolvedConfig;
  std::unique_lock<std::mutex> configLock;
  const detail::JsonValue* value = nullptr;
  if (const auto status = detail::strictLookup(
          config, path, path_length, &view, &resolvedConfig, &configLock, &value);
      status != OFSN_OK) return status;
  if (value->kind != detail::JsonValue::Kind::string) return OFSN_CONFIG_ERR_TYPE_MISMATCH;
  const auto& string_value = value->stringValue;
  *out_length = static_cast<std::uint64_t>(string_value.size());
  if (out_buffer == nullptr) return OFSN_OK;
  if (out_capacity < string_value.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!string_value.empty()) std::memcpy(out_buffer, string_value.data(), string_value.size());
  return OFSN_OK;
}

ofsn_status_t getBoolean(ofsn_config_t* config, const char* path,
                         std::uint64_t path_length, std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  std::string_view view;
  std::shared_ptr<ofsn_config_t> resolvedConfig;
  std::unique_lock<std::mutex> configLock;
  const detail::JsonValue* value = nullptr;
  if (const auto status = detail::strictLookup(
          config, path, path_length, &view, &resolvedConfig, &configLock, &value);
      status != OFSN_OK) return status;
  if (value->kind != detail::JsonValue::Kind::boolean) return OFSN_CONFIG_ERR_TYPE_MISMATCH;
  *out_value = value->booleanValue ? 1 : 0;
  return OFSN_OK;
}

ofsn_status_t getNumber(ofsn_config_t* config, const char* path,
                        std::uint64_t path_length, double* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  std::string_view view;
  std::shared_ptr<ofsn_config_t> resolvedConfig;
  std::unique_lock<std::mutex> configLock;
  const detail::JsonValue* value = nullptr;
  if (const auto status = detail::strictLookup(
          config, path, path_length, &view, &resolvedConfig, &configLock, &value);
      status != OFSN_OK) return status;
  if (value->kind != detail::JsonValue::Kind::number) return OFSN_CONFIG_ERR_TYPE_MISMATCH;
  *out_value = value->numberValue;
  return OFSN_OK;
}

ofsn_status_t findPointer(ofsn_config_t* config, const char* pointer,
                          std::uint64_t pointer_length, std::uint8_t* out_buffer,
                          std::uint64_t out_capacity, std::uint64_t* out_length) noexcept {
  return detail::findCommon(config, pointer, pointer_length, true,
                            out_buffer, out_capacity, out_length);
}

ofsn_status_t getPointer(ofsn_config_t* config, const char* pointer,
                         std::uint64_t pointer_length, std::uint8_t* out_buffer,
                         std::uint64_t out_capacity, std::uint64_t* out_length) noexcept {
  return detail::getCommon(config, pointer, pointer_length, true,
                           out_buffer, out_capacity, out_length);
}

ofsn_status_t dispose(ofsn_config_t* config) noexcept {
  return detail::configRegistry().erase(config);
}

namespace detail {

bool isValidConfigHandle(const ofsn_config_t* const config) noexcept {
  return configRegistry().retain(config) != nullptr;
}

ofsn_status_t swapLayeredSnapshot(
    ofsn_config_t* const config,
    std::shared_ptr<const LayeredSnapshot> next_snapshot) noexcept {
  const auto resolvedConfig = configRegistry().retain(config);
  if (resolvedConfig == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  std::shared_ptr<const LayeredSnapshot> old_snapshot;
  {
    std::lock_guard<std::mutex> lock(resolvedConfig->mutex);
    old_snapshot = std::move(resolvedConfig->layered);
    resolvedConfig->layered = std::move(next_snapshot);
    resolvedConfig->sources.clear();
  }
  // 在锁外释放旧快照，确保高并发读线程零阻塞且 0 UAF。
  old_snapshot.reset();
  return OFSN_OK;
}

ofsn_status_t loadLayeredSnapshot(
    const ofsn_config_t* const config,
    std::shared_ptr<const LayeredSnapshot>* const out_snapshot,
    ofsl::ofstd::TextStorage* const out_legacy_source_name,
    const char* const pointer,
    const std::size_t pointer_len,
    bool* const out_legacy_found) {
  const auto resolvedConfig = configRegistry().retain(config);
  if (resolvedConfig == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  *out_legacy_found = false;
  std::lock_guard<std::mutex> lock(resolvedConfig->mutex);
  if (resolvedConfig->layered != nullptr && resolvedConfig->layered->active) {
    *out_snapshot = resolvedConfig->layered;
    return OFSN_OK;
  }
  if (!resolvedConfig->sources.empty()) {
    const ofsl::ofstd::TextStorage ptr_copy(pointer, pointer_len);
    for (const auto& source : resolvedConfig->sources) {
      const auto resolved = resolvePointer(source.root, ptr_copy);
      if (resolved.status != OFSN_OK) return resolved.status;
      if (resolved.value != nullptr) {
        *out_legacy_found = true;
        *out_legacy_source_name = source.name;
        return OFSN_OK;
      }
    }
  }
  return OFSN_OK;
}

}  // namespace detail

}  // namespace ofsl::config
