// @aiep ofsl-network-v2-4-websocket-plan#feature/network-websocket-package
#include "network_websocket_core.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../ofstd/ofstd_canonical_json.h"
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <span>
#include <stdexcept>
#include <string_view>

namespace ofsl::network_websocket {
namespace {
using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;
#include "network_websocket_frame_lower.inc"

using WebSocketTable =
    runtime::l0::GenerationalHandleTable<std::shared_ptr<WebSocketConnectionCore>, 16U>;

std::mutex& wsHandleMutex() noexcept {
  static std::mutex m;
  return m;
}

WebSocketTable& wsHandleTable() noexcept {
  static WebSocketTable table(
      runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
      WebSocketTable::maxPlatformPointerGeneration());
  return table;
}

[[nodiscard]] ofsn_websocket_connection_t* allocateWsHandle(
    std::shared_ptr<WebSocketConnectionCore> value) {
  std::lock_guard lock(wsHandleMutex());
  const std::uint64_t id = wsHandleTable().allocate(std::move(value));
  if (id == 0U) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_RESOURCE_EXHAUSTED, "WebSocket handle 超过实例限额");
  }
  return reinterpret_cast<ofsn_websocket_connection_t*>(static_cast<std::uintptr_t>(id));
}

[[nodiscard]] std::shared_ptr<WebSocketConnectionCore> borrowWsHandle(
    ofsn_websocket_connection_t* handle) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return {};
  std::lock_guard lock(wsHandleMutex());
  auto* slot = wsHandleTable().borrow(id);
  return slot != nullptr ? *slot : std::shared_ptr<WebSocketConnectionCore>{};
}

[[nodiscard]] bool releaseWsHandle(
    ofsn_websocket_connection_t* handle,
    std::shared_ptr<WebSocketConnectionCore>* outValue) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return false;
  std::lock_guard lock(wsHandleMutex());
  return wsHandleTable().release(id, outValue);
}

inline constexpr std::int64_t kProviderValues[] = {1, 2, 3, 4, 5, 6, 7};
inline constexpr std::int64_t kTransportValues[] = {1, 2, 3, 4};
inline constexpr std::int64_t kStateValues[] = {1, 2, 3, 4, 5};
inline constexpr CanonicalJsonTypeDescriptor kProviderMode{CanonicalJsonTypeKind::enumeration, "NetworkProviderModeWire", nullptr, nullptr, nullptr, nullptr, 0, kProviderValues, 7};
inline constexpr CanonicalJsonTypeDescriptor kTransport{CanonicalJsonTypeKind::enumeration, "NetworkTransportSemanticsWire", nullptr, nullptr, nullptr, nullptr, 0, kTransportValues, 4};
inline constexpr CanonicalJsonTypeDescriptor kState{CanonicalJsonTypeKind::enumeration, "WebSocketConnectionStateWire", nullptr, nullptr, nullptr, nullptr, 0, kStateValues, 5};
inline constexpr CanonicalJsonTypeDescriptor kOptionalU32{CanonicalJsonTypeKind::optional, "optional_uint32", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalU64{CanonicalJsonTypeKind::optional, "optional_uint64", &ofsl::ofstd::kCanonicalJsonUInt64Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalU16{CanonicalJsonTypeKind::optional, "optional_uint16", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalProvider{CanonicalJsonTypeKind::optional, "optional_provider", &kProviderMode};
inline constexpr CanonicalJsonTypeDescriptor kOptionalTransport{CanonicalJsonTypeKind::optional, "optional_transport", &kTransport};
inline constexpr CanonicalJsonTypeDescriptor kOptionalString{CanonicalJsonTypeKind::optional, "optional_string", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kHeaderFields[] = {
    {"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"value", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kHeader{CanonicalJsonTypeKind::structure, "NetworkHeaderWire", nullptr, nullptr, nullptr, kHeaderFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kHeaderArray{CanonicalJsonTypeKind::array, "NetworkHeaderWireArray", &kHeader};
inline constexpr CanonicalJsonFieldDescriptor kHeadersFields[] = {{"entries", &kHeaderArray}};
inline constexpr CanonicalJsonTypeDescriptor kHeaders{CanonicalJsonTypeKind::structure, "NetworkHeadersWire", nullptr, nullptr, nullptr, kHeadersFields, 1};
inline constexpr CanonicalJsonTypeDescriptor kOptionalHeaders{CanonicalJsonTypeKind::optional, "optional_headers", &kHeaders};
inline constexpr CanonicalJsonTypeDescriptor kStringArray{CanonicalJsonTypeKind::array, "string_array", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kConnectFields[] = {
    {"timeoutMs", &kOptionalU32}, {"provider", &kOptionalProvider},
    {"headers", &kOptionalHeaders}, {"subprotocols", &kStringArray},
    {"maxMessageBytes", &kOptionalU64}, {"trustRef", &kOptionalString},
};
inline constexpr CanonicalJsonTypeDescriptor kConnectOptions{CanonicalJsonTypeKind::structure, "WebSocketConnectOptions", nullptr, nullptr, nullptr, kConnectFields, 6};
inline constexpr CanonicalJsonTypeDescriptor kOptionalConnect{CanonicalJsonTypeKind::optional, "optional_connect_options", &kConnectOptions};
inline constexpr CanonicalJsonFieldDescriptor kReadFields[] = {
    {"timeoutMs", &kOptionalU32}, {"maxMessageBytes", &kOptionalU64},
};
inline constexpr CanonicalJsonTypeDescriptor kReadOptions{CanonicalJsonTypeKind::structure, "WebSocketReadOptions", nullptr, nullptr, nullptr, kReadFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kOptionalRead{CanonicalJsonTypeKind::optional, "optional_read_options", &kReadOptions};
inline constexpr CanonicalJsonFieldDescriptor kOperationFields[] = {
    {"timeoutMs", &kOptionalU32}, {"provider", &kOptionalProvider},
};
inline constexpr CanonicalJsonTypeDescriptor kOperationOptions{CanonicalJsonTypeKind::structure, "NetworkOperationOptionsWire", nullptr, nullptr, nullptr, kOperationFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kOptionalOperation{CanonicalJsonTypeKind::optional, "optional_operation_options", &kOperationOptions};
inline constexpr CanonicalJsonFieldDescriptor kProviderFields[] = {
    {"mode", &kProviderMode}, {"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"version", &kOptionalString}, {"capabilities", &kStringArray},
    {"limitations", &kStringArray}, {"transportSemantics", &kOptionalTransport},
};
inline constexpr CanonicalJsonTypeDescriptor kProvider{CanonicalJsonTypeKind::structure, "NetworkProviderIdentityWire", nullptr, nullptr, nullptr, kProviderFields, 6};
inline constexpr CanonicalJsonFieldDescriptor kInfoFields[] = {
    {"url", &ofsl::ofstd::kCanonicalJsonStringDescriptor}, {"provider", &kProvider},
    {"subprotocol", &kOptionalString}, {"state", &kState},
};
inline constexpr CanonicalJsonTypeDescriptor kInfo{CanonicalJsonTypeKind::structure, "WebSocketConnectionInfo", nullptr, nullptr, nullptr, kInfoFields, 4};
inline constexpr CanonicalJsonFieldDescriptor kMessageFields[] = {{"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor}};
inline constexpr CanonicalJsonTypeDescriptor kMessage{CanonicalJsonTypeKind::structure, "NetworkMessageWire", nullptr, nullptr, nullptr, kMessageFields, 1};

[[nodiscard]] ByteStorage carrier(const std::uint8_t* data, std::uint64_t length) {
  if (length > 64ULL * 1024ULL * 1024ULL || length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "WebSocket raw carrier 过大");
  }
  if (length == 0) return {};
  return {data, data + static_cast<std::size_t>(length)};
}
template <typename T>
[[nodiscard]] std::optional<T> optionalUnsigned(const CanonicalJsonValue& value) {
  if (value.kind == CanonicalJsonValue::Kind::null_value) return std::nullopt;
  if (value.unsignedValue > static_cast<std::uint64_t>(std::numeric_limits<T>::max())) throw std::invalid_argument("WebSocket canonical integer 越界");
  return static_cast<T>(value.unsignedValue);
}
template <typename T>
[[nodiscard]] std::optional<T> optionalEnum(const CanonicalJsonValue& value) {
  if (value.kind == CanonicalJsonValue::Kind::null_value) return std::nullopt;
  return static_cast<T>(value.signedValue);
}
[[nodiscard]] NetworkHeadersWire lowerHeaders(const CanonicalJsonValue& value) {
  NetworkHeadersWire result;
  for (const auto& item : ofsl::ofstd::canonicalJsonMember(value, "entries").elements) {
    result.entries.push_back({ofsl::ofstd::canonicalJsonMember(item, "name").stringValue, ofsl::ofstd::canonicalJsonMember(item, "value").stringValue});
  }
  return result;
}
[[nodiscard]] WebSocketConnectOptions lowerConnect(const CanonicalJsonValue& value) {
  WebSocketConnectOptions result;
  result.timeoutMs = optionalUnsigned<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(value, "timeoutMs")).value_or(30000U);
  result.provider = optionalEnum<network::pal::NetworkProviderMode>(ofsl::ofstd::canonicalJsonMember(value, "provider")).value_or(network::pal::NetworkProviderMode::Auto);
  const auto& headers = ofsl::ofstd::canonicalJsonMember(value, "headers");
  if (headers.kind != CanonicalJsonValue::Kind::null_value) result.headers = lowerHeaders(headers);
  for (const auto& item : ofsl::ofstd::canonicalJsonMember(value, "subprotocols").elements) result.subprotocols.push_back(item.stringValue);
  result.maxMessageBytes = optionalUnsigned<std::uint64_t>(ofsl::ofstd::canonicalJsonMember(value, "maxMessageBytes")).value_or(16777216ULL);
  const auto& trustRef = ofsl::ofstd::canonicalJsonMember(value, "trustRef");
  if (trustRef.kind != CanonicalJsonValue::Kind::null_value) result.trustRef = trustRef.stringValue; lowerWebSocketV217Options(value, result);
  return result;
}
[[nodiscard]] WebSocketConnectOptions decodeConnect(const std::uint8_t* data, std::uint64_t length) {
  if (length == 0) return {};
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(carrier(data, length), kOptionalConnect);
  return value.kind == CanonicalJsonValue::Kind::null_value ? WebSocketConnectOptions{} : lowerConnect(value);
}
[[nodiscard]] WebSocketReadOptions lowerRead(const CanonicalJsonValue& value) {
  return {optionalUnsigned<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(value, "timeoutMs")).value_or(30000U),
          optionalUnsigned<std::uint64_t>(ofsl::ofstd::canonicalJsonMember(value, "maxMessageBytes")).value_or(16777216ULL)};
}
[[nodiscard]] WebSocketReadOptions decodeRead(const std::uint8_t* data, std::uint64_t length) {
  if (length == 0) return {};
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(carrier(data, length), kOptionalRead);
  return value.kind == CanonicalJsonValue::Kind::null_value ? WebSocketReadOptions{} : lowerRead(value);
}
[[nodiscard]] NetworkOperationOptionsWire decodeOperation(const std::uint8_t* data, std::uint64_t length) {
  if (length == 0) return {};
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(carrier(data, length), kOptionalOperation);
  if (value.kind == CanonicalJsonValue::Kind::null_value) return {};
  return {optionalUnsigned<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(value, "timeoutMs")).value_or(30000U),
          optionalEnum<network::pal::NetworkProviderMode>(ofsl::ofstd::canonicalJsonMember(value, "provider")).value_or(network::pal::NetworkProviderMode::Auto)};
}
[[nodiscard]] CanonicalJsonValue strings(const std::vector<std::string>& values) {
  std::vector<CanonicalJsonValue> result;
  for (const auto& value : values) result.push_back(CanonicalJsonValue::string(value));
  return CanonicalJsonValue::array(std::move(result));
}
[[nodiscard]] CanonicalJsonValue raiseHeaders(const NetworkHeadersWire& value) {
  std::vector<CanonicalJsonValue> result;
  for (const auto& header : value.entries) result.push_back(CanonicalJsonValue::object({{"name", CanonicalJsonValue::string(header.name)}, {"value", CanonicalJsonValue::string(header.value)}}));
  return CanonicalJsonValue::object({{"entries", CanonicalJsonValue::array(std::move(result))}});
}
[[nodiscard]] CanonicalJsonValue raiseProvider(const NetworkProviderIdentityWire& value) {
  return CanonicalJsonValue::object({{"capabilities", strings(value.capabilities)}, {"limitations", strings(value.limitations)}, {"mode", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value.mode))}, {"name", CanonicalJsonValue::string(value.name)}, {"transportSemantics", value.transportSemantics ? CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(*value.transportSemantics)) : CanonicalJsonValue{}}, {"version", value.version ? CanonicalJsonValue::string(*value.version) : CanonicalJsonValue{}}});
}
[[nodiscard]] ByteStorage raiseInfo(const WebSocketConnectionInfo& value) {
  return ofsl::ofstd::encodeCanonicalJsonValue(CanonicalJsonValue::object({{"provider", raiseProvider(value.provider)}, {"state", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value.state))}, {"subprotocol", value.subprotocol ? CanonicalJsonValue::string(*value.subprotocol) : CanonicalJsonValue{}}, {"url", CanonicalJsonValue::string(value.url)}}), kInfo);
}
[[nodiscard]] ByteStorage raiseMessage(const NetworkMessageWire& value) {
  return ofsl::ofstd::encodeCanonicalJsonValue(CanonicalJsonValue::object({{"kind", CanonicalJsonValue::string(std::holds_alternative<NetworkTextMessageWire>(value) ? "text" : "binary")}}), kMessage);
}
[[nodiscard]] ofsn_status_t copy(std::span<const std::byte> value, std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (length == nullptr) return OFSN_ERR_NULL_PTR;
  *length = static_cast<std::uint64_t>(value.size());
  if (capacity < *length || (output == nullptr && *length != 0)) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!value.empty()) std::memcpy(output, value.data(), value.size());
  return OFSN_OK;
}
template <typename F>
ofsn_status_t translate(F&& function) noexcept {
  try { function(); return OFSN_OK; }
  catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (const std::invalid_argument&) { return OFSN_ERR_INVALID_ARG; }
  catch (const network::pal::NetworkProviderError& error) { return error.status(); }
  catch (...) { return OFSN_ERR_INTERNAL; }
}
[[nodiscard]] std::optional<std::uint16_t> closeCode(const std::uint8_t* data, std::uint64_t length) {
  if (length == 0) return std::nullopt;
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(carrier(data, length), kOptionalU16);
  return optionalUnsigned<std::uint16_t>(value);
}
[[nodiscard]] std::string decodeCloseReason(const std::uint8_t* data, std::uint64_t length) {
  if (length == 0) return {};
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(carrier(data, length), kOptionalString);
  return value.kind == CanonicalJsonValue::Kind::null_value ? std::string{} : value.stringValue;
}
}  // namespace

ofsn_status_t connect(const ofsn_context_t* auth, const char* url, std::uint64_t urlLength,
                      const std::uint8_t* options, std::uint64_t optionsLength,
                      ofsn_websocket_connection_t** outHandle) noexcept {
  if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
  *outHandle = nullptr;
  if ((url == nullptr && urlLength != 0) || (options == nullptr && optionsLength != 0)) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    auto value = WebSocketCore{}.connect(auth, std::string(url == nullptr ? "" : url, static_cast<std::size_t>(urlLength)), decodeConnect(options, optionsLength));
    *outHandle = allocateWsHandle(std::shared_ptr<WebSocketConnectionCore>(std::move(value)));
  });
}
ofsn_status_t read(const ofsn_context_t* auth, ofsn_websocket_connection_t* connection,
                   const std::uint8_t* options, std::uint64_t optionsLength,
                   std::uint8_t* outFrameInfo, std::uint64_t outFrameInfoCapacity,
                   std::uint64_t* outFrameInfoLength, std::uint8_t* outPayload,
                   std::uint64_t outPayloadCapacity, std::uint64_t* outPayloadLength) noexcept {
  if (connection == nullptr || outFrameInfoLength == nullptr || outPayloadLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outFrameInfoLength = 0; *outPayloadLength = 0;
  if (options == nullptr && optionsLength != 0) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    const auto core = borrowWsHandle(connection);
    if (!core) throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket connection 已释放");
    const auto message = core->read(auth, decodeRead(options, optionsLength));
    const auto metadata = raiseMessage(message);
    if (auto status = copy({reinterpret_cast<const std::byte*>(metadata.data()), metadata.size()}, outFrameInfo, outFrameInfoCapacity, outFrameInfoLength); status != OFSN_OK) throw network::pal::NetworkProviderError(status, "WebSocket frame metadata 输出不足");
    if (const auto* text = std::get_if<NetworkTextMessageWire>(&message)) {
      if (auto status = copy({reinterpret_cast<const std::byte*>(text->text.data()), text->text.size()}, outPayload, outPayloadCapacity, outPayloadLength); status != OFSN_OK) throw network::pal::NetworkProviderError(status, "WebSocket text payload 输出不足");
    } else {
      if (auto status = copy(std::get<NetworkBinaryMessageWire>(message).data, outPayload, outPayloadCapacity, outPayloadLength); status != OFSN_OK) throw network::pal::NetworkProviderError(status, "WebSocket binary payload 输出不足");
    }
  });
}
ofsn_status_t write(const ofsn_context_t* auth, ofsn_websocket_connection_t* connection,
                    const std::uint8_t* messageInfo, std::uint64_t messageInfoLength,
                    const std::uint8_t* payload, std::uint64_t payloadLength,
                    const std::uint8_t* options, std::uint64_t optionsLength) noexcept {
  if (connection == nullptr) return OFSN_ERR_NULL_PTR;
  if ((messageInfo == nullptr && messageInfoLength != 0) || (payload == nullptr && payloadLength != 0) || (options == nullptr && optionsLength != 0)) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    const auto core = borrowWsHandle(connection);
    if (!core || messageInfoLength == 0) throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket connection 或 message metadata 不可用");
    const auto value = ofsl::ofstd::decodeCanonicalJsonValue(carrier(messageInfo, messageInfoLength), kMessage);
    const auto& kind = ofsl::ofstd::canonicalJsonMember(value, "kind").stringValue;
    const auto bytes = std::span<const std::byte>(reinterpret_cast<const std::byte*>(payload), static_cast<std::size_t>(payloadLength));
    NetworkMessageWire message;
    if (kind == "text") message = NetworkTextMessageWire{std::string(reinterpret_cast<const char*>(payload), static_cast<std::size_t>(payloadLength))};
    else if (kind == "binary") message = NetworkBinaryMessageWire{NetworkBytesWire(bytes.begin(), bytes.end())};
    else throw std::invalid_argument("WebSocket message kind 非法");
    core->write(auth, message, decodeOperation(options, optionsLength));
  });
}
ofsn_status_t info(const ofsn_context_t* auth, ofsn_websocket_connection_t* connection,
                   std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (connection == nullptr || length == nullptr) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return translate([&] {
    const auto core = borrowWsHandle(connection);
    if (!core) throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket connection 已释放");
    const auto encoded = raiseInfo(core->info(auth));
    if (auto status = copy({reinterpret_cast<const std::byte*>(encoded.data()), encoded.size()}, output, capacity, length); status != OFSN_OK) throw network::pal::NetworkProviderError(status, "WebSocket info 输出不足");
  });
}
ofsn_status_t close(const ofsn_context_t* auth, ofsn_websocket_connection_t* connection,
                    const std::uint8_t* code, std::uint64_t codeLength,
                    const std::uint8_t* reason, std::uint64_t reasonLength) noexcept {
  if (connection == nullptr) return OFSN_ERR_NULL_PTR;
  if ((code == nullptr && codeLength != 0) || (reason == nullptr && reasonLength != 0)) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    const auto core = borrowWsHandle(connection);
    if (!core) throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket connection 已释放");
    core->close(auth, closeCode(code, codeLength), decodeCloseReason(reason, reasonLength));
  });
}
ofsn_status_t dispose(ofsn_websocket_connection_t* connection) noexcept {
  if (connection == nullptr) return OFSN_ERR_NULL_PTR;
  std::shared_ptr<WebSocketConnectionCore> released;
  if (!releaseWsHandle(connection, &released)) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (released) released->dispose();
  return OFSN_OK;
}
}  // namespace ofsl::network_websocket
