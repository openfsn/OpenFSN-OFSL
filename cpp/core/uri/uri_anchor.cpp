// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
// URI Core 同步锚点：canonical JSON 载体在这里转换，解析语义只在 uri_core 中实现。

#include "uri_core.h"
#include "uri_core.hpp"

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

namespace ofsl::uri {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;

inline constexpr CanonicalJsonTypeDescriptor kOptionalUriStringDescriptor{
    CanonicalJsonTypeKind::optional, "optional_uri_string", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalUriPortDescriptor{
    CanonicalJsonTypeKind::optional, "optional_uri_port", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor};

inline constexpr CanonicalJsonFieldDescriptor kUriReferenceFields[] = {
    {"authority", &kOptionalUriStringDescriptor},
    {"fragment", &kOptionalUriStringDescriptor},
    {"path", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"query", &kOptionalUriStringDescriptor},
    {"scheme", &kOptionalUriStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kUriReferenceDescriptor{
    CanonicalJsonTypeKind::structure, "URIReference", nullptr, nullptr,
    nullptr, kUriReferenceFields, 5};

inline constexpr CanonicalJsonFieldDescriptor kUrlPartsFields[] = {
    {"fragment", &kOptionalUriStringDescriptor},
    {"host", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"password", &kOptionalUriStringDescriptor},
    {"path", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"port", &kOptionalUriPortDescriptor},
    {"query", &kOptionalUriStringDescriptor},
    {"scheme", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"username", &kOptionalUriStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kUrlPartsDescriptor{
    CanonicalJsonTypeKind::structure, "URLParts", nullptr, nullptr,
    nullptr, kUrlPartsFields, 8};

inline constexpr CanonicalJsonFieldDescriptor kQueryEntryFields[] = {
    {"key", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"value", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kQueryEntryDescriptor{
    CanonicalJsonTypeKind::structure, "QueryEntry", nullptr, nullptr,
    nullptr, kQueryEntryFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kQueryEntryArrayDescriptor{
    CanonicalJsonTypeKind::array, "QueryEntryArray", &kQueryEntryDescriptor};

[[nodiscard]] ofsn_status_t validateOutputPointers(
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (outLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuffer == nullptr && outCapacity != 0U) return OFSN_ERR_NULL_PTR;
  return OFSN_OK;
}

[[nodiscard]] ofsn_status_t validateInputPointer(const char* input, std::uint64_t length) noexcept {
  return input == nullptr && length != 0U ? OFSN_ERR_NULL_PTR : OFSN_OK;
}

[[nodiscard]] ofsn_status_t validateInputPointer(const std::uint8_t* input, std::uint64_t length) noexcept {
  return input == nullptr && length != 0U ? OFSN_ERR_NULL_PTR : OFSN_OK;
}

[[nodiscard]] ByteStorage copyCarrierChecked(const std::uint8_t* data, std::uint64_t length) {
  if (length > detail::kMaxStructuredInputBytes
      || length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw std::bad_alloc();
  }
  if (length == 0U) return {};
  return {data, data + static_cast<std::size_t>(length)};
}

[[nodiscard]] ofsn_status_t writeUriBytes(
    const std::uint8_t* data,
    std::size_t size,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  const auto required = static_cast<std::uint64_t>(size);
  *outLength = required;
  if (size > detail::kMaxOutputCarrierBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (outBuffer == nullptr) return OFSN_OK;
  if (outCapacity < required) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (required > 0U) std::memcpy(outBuffer, data, size);
  return OFSN_OK;
}

[[nodiscard]] ofsn_status_t writeUriString(
    const std::string& value,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  return writeUriBytes(
      reinterpret_cast<const std::uint8_t*>(value.data()),
      value.size(), outBuffer, outCapacity, outLength);
}

[[nodiscard]] std::string_view inputView(const char* input, std::uint64_t length) noexcept {
  return {input == nullptr ? "" : input, static_cast<std::size_t>(length)};
}

[[nodiscard]] CanonicalJsonValue optionalStringValue(const std::optional<std::string>& value) {
  return value.has_value() ? CanonicalJsonValue::string(*value) : CanonicalJsonValue{};
}

[[nodiscard]] CanonicalJsonValue encodeUriReferenceValue(const URIReference& reference) {
  return CanonicalJsonValue::object({
      {"authority", optionalStringValue(reference.authority)},
      {"fragment", optionalStringValue(reference.fragment)},
      {"path", CanonicalJsonValue::string(reference.path)},
      {"query", optionalStringValue(reference.query)},
      {"scheme", optionalStringValue(reference.scheme)},
  });
}

[[nodiscard]] URIReference lowerUriReference(const CanonicalJsonValue& input) {
  URIReference reference;
  const auto& authority = ofsl::ofstd::canonicalJsonMember(input, "authority");
  if (authority.kind != CanonicalJsonValue::Kind::null_value) reference.authority = authority.stringValue;
  const auto& fragment = ofsl::ofstd::canonicalJsonMember(input, "fragment");
  if (fragment.kind != CanonicalJsonValue::Kind::null_value) reference.fragment = fragment.stringValue;
  reference.path = ofsl::ofstd::canonicalJsonMember(input, "path").stringValue;
  const auto& query = ofsl::ofstd::canonicalJsonMember(input, "query");
  if (query.kind != CanonicalJsonValue::Kind::null_value) reference.query = query.stringValue;
  const auto& scheme = ofsl::ofstd::canonicalJsonMember(input, "scheme");
  if (scheme.kind != CanonicalJsonValue::Kind::null_value) reference.scheme = scheme.stringValue;
  return reference;
}

[[nodiscard]] CanonicalJsonValue encodeUrlPartsValue(const URLParts& parts) {
  return CanonicalJsonValue::object({
      {"fragment", optionalStringValue(parts.fragment)},
      {"host", CanonicalJsonValue::string(parts.host)},
      {"password", optionalStringValue(parts.password)},
      {"path", CanonicalJsonValue::string(parts.path)},
      {"port", parts.port.has_value()
          ? CanonicalJsonValue::unsignedInteger(*parts.port) : CanonicalJsonValue{}},
      {"query", optionalStringValue(parts.query)},
      {"scheme", CanonicalJsonValue::string(parts.scheme)},
      {"username", optionalStringValue(parts.username)},
  });
}

[[nodiscard]] URLParts lowerUrlParts(const CanonicalJsonValue& input) {
  URLParts parts;
  parts.scheme = ofsl::ofstd::canonicalJsonMember(input, "scheme").stringValue;
  parts.host = ofsl::ofstd::canonicalJsonMember(input, "host").stringValue;
  parts.path = ofsl::ofstd::canonicalJsonMember(input, "path").stringValue;
  const auto& username = ofsl::ofstd::canonicalJsonMember(input, "username");
  if (username.kind != CanonicalJsonValue::Kind::null_value) parts.username = username.stringValue;
  const auto& password = ofsl::ofstd::canonicalJsonMember(input, "password");
  if (password.kind != CanonicalJsonValue::Kind::null_value) parts.password = password.stringValue;
  const auto& port = ofsl::ofstd::canonicalJsonMember(input, "port");
  if (port.kind != CanonicalJsonValue::Kind::null_value) {
    if (port.unsignedValue > 65535ULL) throw std::invalid_argument("URL port 超出 uint16 范围");
    parts.port = static_cast<std::uint16_t>(port.unsignedValue);
  }
  const auto& query = ofsl::ofstd::canonicalJsonMember(input, "query");
  if (query.kind != CanonicalJsonValue::Kind::null_value) parts.query = query.stringValue;
  const auto& fragment = ofsl::ofstd::canonicalJsonMember(input, "fragment");
  if (fragment.kind != CanonicalJsonValue::Kind::null_value) parts.fragment = fragment.stringValue;
  return parts;
}

[[nodiscard]] CanonicalJsonValue encodeQueryEntriesValue(const std::vector<QueryEntry>& entries) {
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

[[nodiscard]] std::vector<QueryEntry> lowerQueryEntries(const CanonicalJsonValue& input) {
  if (input.elements.size() > detail::kMaxQueryEntries) throw std::bad_alloc();
  std::vector<QueryEntry> entries;
  entries.reserve(input.elements.size());
  for (const auto& element : input.elements) {
    entries.push_back({
        ofsl::ofstd::canonicalJsonMember(element, "key").stringValue,
        ofsl::ofstd::canonicalJsonMember(element, "value").stringValue,
    });
  }
  return entries;
}

[[nodiscard]] ofsn_status_t translateException() noexcept {
  try {
    throw;
  } catch (const detail::UnsupportedUriError&) {
    return OFSN_ERR_NOT_SUPPORTED;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

}  // namespace

ofsn_status_t uriParse(
    const char* input,
    std::uint64_t inputLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  const ofsn_status_t outputStatus = validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outputStatus != OFSN_OK) return outputStatus;
  const ofsn_status_t inputStatus = validateInputPointer(input, inputLength);
  if (inputStatus != OFSN_OK) return inputStatus;
  if (inputLength > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    const URIReference parsed = parseUri(inputView(input, inputLength));
    const ByteStorage encoded = ofsl::ofstd::encodeCanonicalJsonValue(
        encodeUriReferenceValue(parsed), kUriReferenceDescriptor);
    return writeUriBytes(encoded.data(), encoded.size(), outBuffer, outCapacity, outLength);
  } catch (...) {
    return translateException();
  }
}

ofsn_status_t uriFormat(
    const std::uint8_t* reference,
    std::uint64_t referenceLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  const ofsn_status_t outputStatus = validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outputStatus != OFSN_OK) return outputStatus;
  const ofsn_status_t inputStatus = validateInputPointer(reference, referenceLength);
  if (inputStatus != OFSN_OK) return inputStatus;
  if (referenceLength == 0U) return OFSN_ERR_INVALID_ARG;
  if (referenceLength > detail::kMaxStructuredInputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    const auto decoded = ofsl::ofstd::decodeCanonicalJsonValue(
        copyCarrierChecked(reference, referenceLength), kUriReferenceDescriptor);
    return writeUriString(formatUri(lowerUriReference(decoded)), outBuffer, outCapacity, outLength);
  } catch (...) {
    return translateException();
  }
}

ofsn_status_t uriResolve(
    const char* base,
    std::uint64_t baseLength,
    const char* reference,
    std::uint64_t referenceLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  const ofsn_status_t outputStatus = validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outputStatus != OFSN_OK) return outputStatus;
  const ofsn_status_t baseStatus = validateInputPointer(base, baseLength);
  if (baseStatus != OFSN_OK) return baseStatus;
  const ofsn_status_t referenceStatus = validateInputPointer(reference, referenceLength);
  if (referenceStatus != OFSN_OK) return referenceStatus;
  if (baseLength > detail::kMaxStringBytes || referenceLength > detail::kMaxStringBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  try {
    const std::string result = resolveUri(inputView(base, baseLength), inputView(reference, referenceLength));
    return writeUriString(result, outBuffer, outCapacity, outLength);
  } catch (...) {
    return translateException();
  }
}

ofsn_status_t uriNormalize(
    const char* input,
    std::uint64_t inputLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  const ofsn_status_t outputStatus = validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outputStatus != OFSN_OK) return outputStatus;
  const ofsn_status_t inputStatus = validateInputPointer(input, inputLength);
  if (inputStatus != OFSN_OK) return inputStatus;
  if (inputLength > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    const std::string result = normalizeUri(inputView(input, inputLength));
    return writeUriString(result, outBuffer, outCapacity, outLength);
  } catch (...) {
    return translateException();
  }
}

ofsn_status_t urlParse(
    const char* input,
    std::uint64_t inputLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  const ofsn_status_t outputStatus = validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outputStatus != OFSN_OK) return outputStatus;
  const ofsn_status_t inputStatus = validateInputPointer(input, inputLength);
  if (inputStatus != OFSN_OK) return inputStatus;
  if (inputLength > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    const URLParts parsed = parseUrl(inputView(input, inputLength));
    const ByteStorage encoded = ofsl::ofstd::encodeCanonicalJsonValue(
        encodeUrlPartsValue(parsed), kUrlPartsDescriptor);
    return writeUriBytes(encoded.data(), encoded.size(), outBuffer, outCapacity, outLength);
  } catch (...) {
    return translateException();
  }
}

ofsn_status_t urlFormat(
    const std::uint8_t* parts,
    std::uint64_t partsLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  const ofsn_status_t outputStatus = validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outputStatus != OFSN_OK) return outputStatus;
  const ofsn_status_t inputStatus = validateInputPointer(parts, partsLength);
  if (inputStatus != OFSN_OK) return inputStatus;
  if (partsLength == 0U) return OFSN_ERR_INVALID_ARG;
  if (partsLength > detail::kMaxStructuredInputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    const auto decoded = ofsl::ofstd::decodeCanonicalJsonValue(
        copyCarrierChecked(parts, partsLength), kUrlPartsDescriptor);
    return writeUriString(formatUrl(lowerUrlParts(decoded)), outBuffer, outCapacity, outLength);
  } catch (...) {
    return translateException();
  }
}

ofsn_status_t formQueryParse(
    const char* query,
    std::uint64_t queryLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  const ofsn_status_t outputStatus = validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outputStatus != OFSN_OK) return outputStatus;
  const ofsn_status_t inputStatus = validateInputPointer(query, queryLength);
  if (inputStatus != OFSN_OK) return inputStatus;
  if (queryLength > detail::kMaxStringBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    const auto entries = parseFormQuery(inputView(query, queryLength));
    const ByteStorage encoded = ofsl::ofstd::encodeCanonicalJsonValue(
        encodeQueryEntriesValue(entries), kQueryEntryArrayDescriptor);
    return writeUriBytes(encoded.data(), encoded.size(), outBuffer, outCapacity, outLength);
  } catch (...) {
    return translateException();
  }
}

ofsn_status_t formQueryFormat(
    const std::uint8_t* entries,
    std::uint64_t entriesLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  const ofsn_status_t outputStatus = validateOutputPointers(outBuffer, outCapacity, outLength);
  if (outputStatus != OFSN_OK) return outputStatus;
  const ofsn_status_t inputStatus = validateInputPointer(entries, entriesLength);
  if (inputStatus != OFSN_OK) return inputStatus;
  if (entriesLength == 0U) return OFSN_ERR_INVALID_ARG;
  if (entriesLength > detail::kMaxStructuredInputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    const auto decoded = ofsl::ofstd::decodeCanonicalJsonValue(
        copyCarrierChecked(entries, entriesLength), kQueryEntryArrayDescriptor);
    return writeUriString(ofsl::uri::formatFormQuery(lowerQueryEntries(decoded)), outBuffer, outCapacity, outLength);
  } catch (...) {
    return translateException();
  }
}

}  // namespace ofsl::uri
