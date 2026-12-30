// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// network_http URL / Query C ABI 锚点：canonical JSON 载体投影到旧视图并共用 URI 纯语法叶子。

#include "network_http_core.h"
#include "network_http_url.hpp"
#include "../uri/uri_syntax.hpp"

#include "../ofstd/ofstd_canonical_json.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <new>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::network_http {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;

constexpr std::uint64_t kMaxUrlJsonCarrierBytes = ofsl::uri::detail::kMaxStructuredInputBytes;

inline constexpr CanonicalJsonTypeDescriptor kOptionalUrlStringDescriptor{
    CanonicalJsonTypeKind::optional, "optional_url_string", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalUrlPortDescriptor{
    CanonicalJsonTypeKind::optional, "optional_url_port", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor};

inline constexpr CanonicalJsonFieldDescriptor kUrlPartsFields[] = {
    {"fragment", &kOptionalUrlStringDescriptor},
    {"host", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"password", &kOptionalUrlStringDescriptor},
    {"path", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"port", &kOptionalUrlPortDescriptor},
    {"query", &kOptionalUrlStringDescriptor},
    {"scheme", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"username", &kOptionalUrlStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kUrlPartsDescriptor{
    CanonicalJsonTypeKind::structure, "URLParts", nullptr, nullptr,
    nullptr, kUrlPartsFields, 8};

inline constexpr CanonicalJsonFieldDescriptor kUrlQueryEntryFields[] = {
    {"key", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"value", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kUrlQueryEntryDescriptor{
    CanonicalJsonTypeKind::structure, "URLQueryEntry", nullptr, nullptr,
    nullptr, kUrlQueryEntryFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kUrlQueryEntryArrayDescriptor{
    CanonicalJsonTypeKind::array, "URLQueryEntryArray", &kUrlQueryEntryDescriptor};

[[nodiscard]] ByteStorage copyCarrierChecked(const std::uint8_t* data, std::uint64_t length) {
  if (length > kMaxUrlJsonCarrierBytes
      || length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw std::bad_alloc();
  }
  if (length == 0U) return {};
  return {data, data + static_cast<std::size_t>(length)};
}

[[nodiscard]] ofsn_status_t writeTwoPhaseBytes(
    const std::uint8_t* data,
    std::size_t size,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (outLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuffer == nullptr && outCapacity != 0U) return OFSN_ERR_NULL_PTR;
  const auto required = static_cast<std::uint64_t>(size);
  *outLength = required;
  if (outCapacity < required || (outBuffer == nullptr && required != 0U)) {
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (required > 0U) {
    std::memcpy(outBuffer, data, size);
  }
  return OFSN_OK;
}

[[nodiscard]] CanonicalJsonValue encodeUrlPartsValue(const URLParts& parts) {
  return CanonicalJsonValue::object({
      {"fragment", parts.fragment.has_value()
          ? CanonicalJsonValue::string(*parts.fragment) : CanonicalJsonValue{}},
      {"host", CanonicalJsonValue::string(parts.host)},
      {"password", parts.password.has_value()
          ? CanonicalJsonValue::string(*parts.password) : CanonicalJsonValue{}},
      {"path", CanonicalJsonValue::string(parts.path)},
      {"port", parts.port.has_value()
          ? CanonicalJsonValue::unsignedInteger(*parts.port) : CanonicalJsonValue{}},
      {"query", parts.query.has_value()
          ? CanonicalJsonValue::string(*parts.query) : CanonicalJsonValue{}},
      {"scheme", CanonicalJsonValue::string(parts.scheme)},
      {"username", parts.username.has_value()
          ? CanonicalJsonValue::string(*parts.username) : CanonicalJsonValue{}},
  });
}

[[nodiscard]] URLParts lowerUrlParts(const CanonicalJsonValue& input) {
  URLParts parts;
  parts.scheme = ofsl::ofstd::canonicalJsonMember(input, "scheme").stringValue;
  parts.host = ofsl::ofstd::canonicalJsonMember(input, "host").stringValue;
  parts.path = ofsl::ofstd::canonicalJsonMember(input, "path").stringValue;

  const auto& username = ofsl::ofstd::canonicalJsonMember(input, "username");
  if (username.kind != CanonicalJsonValue::Kind::null_value) {
    parts.username = username.stringValue;
  }
  const auto& password = ofsl::ofstd::canonicalJsonMember(input, "password");
  if (password.kind != CanonicalJsonValue::Kind::null_value) {
    parts.password = password.stringValue;
  }
  const auto& port = ofsl::ofstd::canonicalJsonMember(input, "port");
  if (port.kind != CanonicalJsonValue::Kind::null_value) {
    if (port.unsignedValue > 65535ULL) {
      throw std::invalid_argument("URL port 超出 uint16 范围");
    }
    parts.port = static_cast<std::uint16_t>(port.unsignedValue);
  }
  const auto& query = ofsl::ofstd::canonicalJsonMember(input, "query");
  if (query.kind != CanonicalJsonValue::Kind::null_value) {
    parts.query = query.stringValue;
  }
  const auto& fragment = ofsl::ofstd::canonicalJsonMember(input, "fragment");
  if (fragment.kind != CanonicalJsonValue::Kind::null_value) {
    parts.fragment = fragment.stringValue;
  }
  return parts;
}

[[nodiscard]] CanonicalJsonValue encodeQueryEntriesValue(const std::vector<URLQueryEntry>& entries) {
  std::vector<CanonicalJsonValue> items;
  items.reserve(entries.size());
  for (const auto& entry : entries) {
    items.push_back(CanonicalJsonValue::object({
        {"key", CanonicalJsonValue::string(entry.key)},
        {"value", CanonicalJsonValue::string(entry.value)},
    }));
  }
  return CanonicalJsonValue::array(std::move(items));
}

[[nodiscard]] std::vector<URLQueryEntry> lowerQueryEntries(const CanonicalJsonValue& input) {
  if (input.elements.size() > kMaxQueryEntries) {
    throw std::bad_alloc();
  }
  std::vector<URLQueryEntry> entries;
  entries.reserve(input.elements.size());
  for (const auto& element : input.elements) {
    entries.push_back({
        ofsl::ofstd::canonicalJsonMember(element, "key").stringValue,
        ofsl::ofstd::canonicalJsonMember(element, "value").stringValue,
    });
  }
  return entries;
}

}  // namespace

ofsn_status_t urlParse(
    const char* input,
    std::uint64_t inputLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (outLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuffer == nullptr && outCapacity != 0U) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && inputLength != 0U) return OFSN_ERR_NULL_PTR;
  if (inputLength > kMaxUrlBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    const std::string_view view(input == nullptr ? "" : input, static_cast<std::size_t>(inputLength));
    const URLParts parsed = parseUrl(view);
    const ByteStorage encoded = ofsl::ofstd::encodeCanonicalJsonValue(
        encodeUrlPartsValue(parsed), kUrlPartsDescriptor);
    return writeTwoPhaseBytes(encoded.data(), encoded.size(), outBuffer, outCapacity, outLength);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t urlFormat(
    const std::uint8_t* parts,
    std::uint64_t partsLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (outLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuffer == nullptr && outCapacity != 0U) return OFSN_ERR_NULL_PTR;
  if (parts == nullptr && partsLength != 0U) return OFSN_ERR_NULL_PTR;
  if (partsLength == 0U) return OFSN_ERR_INVALID_ARG;
  try {
    const auto decoded = ofsl::ofstd::decodeCanonicalJsonValue(
        copyCarrierChecked(parts, partsLength), kUrlPartsDescriptor);
    const std::string formatted = formatUrl(lowerUrlParts(decoded));
    return writeTwoPhaseBytes(
        reinterpret_cast<const std::uint8_t*>(formatted.data()),
        formatted.size(),
        outBuffer,
        outCapacity,
        outLength);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t urlQueryParse(
    const char* query,
    std::uint64_t queryLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (outLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuffer == nullptr && outCapacity != 0U) return OFSN_ERR_NULL_PTR;
  if (query == nullptr && queryLength != 0U) return OFSN_ERR_NULL_PTR;
  if (queryLength > kMaxUrlBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    const std::string_view view(query == nullptr ? "" : query, static_cast<std::size_t>(queryLength));
    const auto entries = parseUrlQuery(view);
    const ByteStorage encoded = ofsl::ofstd::encodeCanonicalJsonValue(
        encodeQueryEntriesValue(entries), kUrlQueryEntryArrayDescriptor);
    return writeTwoPhaseBytes(encoded.data(), encoded.size(), outBuffer, outCapacity, outLength);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t urlQueryFormat(
    const std::uint8_t* entries,
    std::uint64_t entriesLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (outLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuffer == nullptr && outCapacity != 0U) return OFSN_ERR_NULL_PTR;
  if (entries == nullptr && entriesLength != 0U) return OFSN_ERR_NULL_PTR;
  if (entriesLength == 0U) return OFSN_ERR_INVALID_ARG;
  try {
    const auto decoded = ofsl::ofstd::decodeCanonicalJsonValue(
        copyCarrierChecked(entries, entriesLength), kUrlQueryEntryArrayDescriptor);
    const std::string formatted = formatUrlQuery(lowerQueryEntries(decoded));
    return writeTwoPhaseBytes(
        reinterpret_cast<const std::uint8_t*>(formatted.data()),
        formatted.size(),
        outBuffer,
        outCapacity,
        outLength);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

}  // namespace ofsl::network_http
